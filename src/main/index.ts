// The main process: windows, secrets and the page view for original articles.
// It does no data work; that lives in the data process (src/data).

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BrowserWindow,
  Menu,
  MessageChannelMain,
  WebContentsView,
  app,
  ipcMain,
  nativeTheme,
  powerMonitor,
  safeStorage,
  session,
  shell,
  utilityProcess,
  type MenuItemConstructorOptions,
  type Session,
  type UtilityProcess,
  type WebContents,
} from 'electron';
import { isPrivateHost } from '@shared/hosts';
import type { Rect } from '@shared/types';
import dataProcessPath from '../data/index?modulePath';
import iconPath from '../../build/icon.png?asset';

if (process.env.NEWSAPP_USER_DATA) app.setPath('userData', process.env.NEWSAPP_USER_DATA);

// When the app runs from the source tree it listens on a local port for the Chrome DevTools
// Protocol, so that `tools/ctl.mjs` can look at and drive the running window. A packaged
// build does not, unless NEWSAPP_DEBUG_PORT is set. A test harness that passes its own
// port keeps it.
const debugPort = process.env.NEWSAPP_DEBUG_PORT ?? (app.isPackaged ? '' : '9333');
if (debugPort && debugPort !== '0' && !app.commandLine.hasSwitch('remote-debugging-port')) {
  app.commandLine.appendSwitch('remote-debugging-port', debugPort);
  app.commandLine.appendSwitch('remote-debugging-address', '127.0.0.1');
}

let win: BrowserWindow | null = null;
let data: UtilityProcess | null = null;
let quitting = false;

// ---- the API key

const keyFile = (): string => join(app.getPath('userData'), 'model-key.bin');

function readKey(): string {
  if (process.env.DEEPSEEK_API_KEY) return process.env.DEEPSEEK_API_KEY;
  try {
    if (!existsSync(keyFile()) || !safeStorage.isEncryptionAvailable()) return '';
    return safeStorage.decryptString(readFileSync(keyFile()));
  } catch {
    return '';
  }
}

function sendKey(): void {
  data?.postMessage({ type: 'key', value: readKey() });
}

// ---- the data process

function startData(): void {
  const userData = app.getPath('userData');
  mkdirSync(userData, { recursive: true });
  data = utilityProcess.fork(dataProcessPath, [], {
    serviceName: 'newsapp data',
    env: { ...process.env, NEWSAPP_DB: join(userData, 'newsapp.db') },
    stdio: 'inherit',
  });
  data.once('spawn', () => {
    sendKey();
    if (win) connect(win);
  });
  const child = data;
  child.on('message', (message: { type?: string; id?: number; url?: string }) => {
    if (message?.type !== 'render' || typeof message.id !== 'number' || typeof message.url !== 'string') return;
    const { id, url } = message;
    void renderPage(url).then((rendered) => child.postMessage({ type: 'rendered', id, page: rendered }));
  });
  data.once('exit', (code) => {
    data = null;
    if (quitting) return;
    console.error(`data process exited with code ${code}; restarting`);
    setTimeout(startData, 500);
  });
}

/** Gives the window a fresh channel to the data process. */
function connect(window: BrowserWindow): void {
  if (!data || window.isDestroyed()) return;
  const { port1, port2 } = new MessageChannelMain();
  data.postMessage({ type: 'port' }, [port1]);
  window.webContents.postMessage('data-port', null, [port2]);
}

// ---- the original-page view

let page: WebContentsView | null = null;
let pageShown = false;

function isWeb(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

const site = (url: string): string => {
  try {
    return new URL(url).hostname.split('.').slice(-2).join('.');
  } catch {
    return '';
  }
};

/** Pages being rendered out of sight for reader mode. */
const hiddenPages = new Set<WebContents>();
let pageSession: Session | null = null;

/**
 * The session every remote page runs in, shown or hidden. In memory only: no cookies kept,
 * no preload script, no path to the app, no permissions, and no requests to the reader's
 * own machine or network.
 */
function articleSession(): Session {
  if (pageSession) return pageSession;
  const made = session.fromPartition('article');
  made.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  made.webRequest.onBeforeRequest((details, callback) => {
    let host = '';
    try {
      const target = new URL(details.url);
      if (/^(https?|wss?):$/.test(target.protocol)) host = target.hostname;
    } catch {
      // Not an address a request can go to.
    }
    callback({ cancel: host !== '' && isPrivateHost(host) });
  });
  made.on('will-download', (event, _item, contents) => {
    if (contents && hiddenPages.has(contents)) event.preventDefault();
  });
  // Sites that screen automated clients turn away a browser that names Electron.
  made.setUserAgent(made.getUserAgent().replace(/\s(Electron|newsapp)\/\S+/gi, ''));
  pageSession = made;
  return made;
}

const RENDER_LIMIT_MS = 25_000;
const RENDER_MAX_CHARS = 6 * 1024 * 1024;
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
let renderQueue: Promise<unknown> = Promise.resolve();

/**
 * Loads a page in a hidden window and returns its HTML once its scripts have settled, for
 * sites that refuse a plain request or draw their text with script. One page at a time.
 */
function renderPage(url: string): Promise<{ html: string; url: string } | null> {
  const run = renderQueue.then(() => renderNow(url));
  renderQueue = run.catch(() => null);
  return run.catch(() => null);
}

async function renderNow(url: string): Promise<{ html: string; url: string } | null> {
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    return null;
  }
  if (!isWeb(url) || isPrivateHost(host)) return null;
  const hidden = new BrowserWindow({
    show: false,
    focusable: false,
    skipTaskbar: true,
    width: 1100,
    height: 1400,
    webPreferences: {
      session: articleSession(),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  const contents = hidden.webContents;
  hiddenPages.add(contents);
  contents.setAudioMuted(true);
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', (event, target) => {
    if (site(target) !== site(url)) event.preventDefault();
  });
  const deadline = Date.now() + RENDER_LIMIT_MS;
  try {
    // A challenge page reloads itself, which fails this load; what matters is where it ends up.
    await Promise.race([contents.loadURL(url).catch(() => undefined), sleep(15_000)]);
    let last = -1;
    let steady = 0;
    while (Date.now() < deadline && steady < 2) {
      await sleep(600);
      const state = (await contents
        .executeJavaScript(
          `({ ready: document.readyState, length: document.body ? document.body.innerText.length : 0, title: document.title })`,
        )
        .catch(() => null)) as { ready: string; length: number; title: string } | null;
      if (!state) continue;
      const challenge = /^(just a moment|attention required|checking your browser)/i.test(state.title);
      steady = state.ready === 'complete' && !challenge && state.length > 0 && state.length === last ? steady + 1 : 0;
      last = state.length;
    }
    const html: unknown = await contents.executeJavaScript('document.documentElement.outerHTML');
    if (typeof html !== 'string' || html.length > RENDER_MAX_CHARS) return null;
    return { html, url: contents.getURL() || url };
  } catch {
    return null;
  } finally {
    hiddenPages.delete(contents);
    if (!hidden.isDestroyed()) hidden.destroy();
  }
}

const CHALLENGE_TITLE = /^(just a moment|attention required|checking your browser)/i;

/** The story whose page the view is showing, and where that page ended up after redirects. */
let visit: { story: number; url: string; landed: string | null } | null = null;
let captureTimer: ReturnType<typeof setTimeout> | null = null;
/** The address the view was last asked to show. */
let shownUrl: string | null = null;

const samePage = (a: string, b: string): boolean => {
  try {
    const [x, y] = [new URL(a), new URL(b)];
    return x.host === y.host && x.pathname.replace(/\/$/, '') === y.pathname.replace(/\/$/, '') && x.search === y.search;
  } catch {
    return false;
  }
};

/**
 * Sends the page the reader is looking at to the data process, which saves it whole. Only
 * the story's own page is taken, not pages the reader moved on to, and not a challenge
 * page put in front of it.
 */
async function captureVisit(contents = page?.webContents, held = visit): Promise<void> {
  if (!contents || contents.isDestroyed() || !held || !data) return;
  const current = contents.getURL();
  if (!isWeb(current) || CHALLENGE_TITLE.test(contents.getTitle())) return;
  if (held.landed === null) held.landed = current;
  if (!samePage(current, held.landed) && !samePage(current, held.url)) return;
  const html: unknown = await contents.executeJavaScript('document.documentElement.outerHTML').catch(() => null);
  if (typeof html !== 'string' || html.length > RENDER_MAX_CHARS) return;
  data?.postMessage({ type: 'visited', story: held.story, url: held.url, finalUrl: current, html });
}

/** The window's zoom: the reader's text size as a share of the size the app is drawn for. */
let zoom = 1;

function setZoom(factor: number): void {
  zoom = Math.min(2, Math.max(0.5, factor));
  if (win && !win.isDestroyed()) win.webContents.setZoomFactor(zoom);
  if (page && !page.webContents.isDestroyed()) page.webContents.setZoomFactor(zoom);
}

function showPage(url: string, at: Rect, story: number | null): void {
  if (!win || !isWeb(url)) return;
  // The page measures itself in its own pixels; the view is placed in the window's.
  const rect = {
    x: Math.round(at.x * zoom),
    y: Math.round(at.y * zoom),
    width: Math.round(at.width * zoom),
    height: Math.round(at.height * zoom),
  };
  if (!page) {
    page = new WebContentsView({
      webPreferences: { session: articleSession(), sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    page.webContents.setWindowOpenHandler(({ url: target }) => {
      if (isWeb(target)) void shell.openExternal(target);
      return { action: 'deny' };
    });
    // Once the page has loaded and its scripts have had a moment, keep a copy of it.
    page.webContents.on('did-finish-load', () => {
      page?.webContents.setZoomFactor(zoom);
      if (captureTimer) clearTimeout(captureTimer);
      captureTimer = setTimeout(() => void captureVisit(), 1500);
    });
    page.webContents.on('will-navigate', (event, target) => {
      // Links that leave the article's site open in the browser.
      if (site(target) !== site(page?.webContents.getURL() ?? '')) {
        event.preventDefault();
        if (isWeb(target)) void shell.openExternal(target);
      }
    });
  }
  if (shownUrl !== url) {
    shownUrl = url;
    visit = story === null ? null : { story, url, landed: null };
    void page.webContents.loadURL(url).catch(() => undefined);
  }
  page.setBounds(rect);
  if (!pageShown) {
    win.contentView.addChildView(page);
    pageShown = true;
  }
}

function hidePage(): void {
  // What the reader leaves is the fullest the page has been: scrolled, expanded, loaded.
  if (page && pageShown) void captureVisit();
  if (page && pageShown && win && !win.isDestroyed()) win.contentView.removeChildView(page);
  pageShown = false;
}

function closePage(): void {
  const leaving = page;
  const held = visit;
  const wasShown = pageShown;
  if (leaving && wasShown && win && !win.isDestroyed()) win.contentView.removeChildView(leaving);
  pageShown = false;
  if (captureTimer) clearTimeout(captureTimer);
  captureTimer = null;
  visit = null;
  shownUrl = null;
  page = null;
  if (!leaving) return;
  // Keep a copy of the page being left before its view is closed.
  void (wasShown ? captureVisit(leaving.webContents, held) : Promise.resolve()).finally(() => {
    if (!leaving.webContents.isDestroyed()) leaving.webContents.close();
  });
}

// ---- window

function createWindow(): void {
  win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 900,
    minHeight: 560,
    show: false,
    title: 'newsapp',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 16 },
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#121c1a' : '#edf0ec',
    // Linux takes the window's icon from here; macOS takes it from the app bundle.
    icon: iconPath,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  win.once('ready-to-show', () => win?.show());
  // Whether the reader is at this window, counting the page view inside it. The page's own
  // focus events cannot tell: focus inside the page view looks like the window losing it.
  const active = (is: boolean) => (): void => win?.webContents.send('window:active', is);
  win.on('focus', active(true));
  win.on('blur', active(false));
  win.on('hide', active(false));
  win.on('minimize', active(false));
  win.on('closed', () => {
    closePage();
    win = null;
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isWeb(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    // The app's own page never navigates; a link that tries is opened outside.
    if (url !== win?.webContents.getURL()) {
      event.preventDefault();
      if (isWeb(url)) void shell.openExternal(url);
    }
  });

  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void win.loadFile(join(__dirname, '../renderer/index.html'));
}

// ---- the menu

/**
 * The standard menu, except that the size commands change the reader's text size, which
 * Settings also shows, where the stock ones zoom the window behind its back.
 */
function buildMenu(): void {
  const size = (step: number) => (): void => win?.webContents.send('text-size', step);
  const view: MenuItemConstructorOptions[] = [
    { label: 'Bigger Text', accelerator: 'CommandOrControl+Plus', click: size(1) },
    { label: 'Bigger Text', accelerator: 'CommandOrControl+=', click: size(1), visible: false, acceleratorWorksWhenHidden: true },
    { label: 'Smaller Text', accelerator: 'CommandOrControl+-', click: size(-1) },
    { label: 'Default Text Size', accelerator: 'CommandOrControl+0', click: size(0) },
    { type: 'separator' },
    { role: 'togglefullscreen' },
  ];
  if (!app.isPackaged) view.push({ type: 'separator' }, { role: 'reload' }, { role: 'toggleDevTools' });
  const template: MenuItemConstructorOptions[] = [
    { role: 'editMenu' },
    { label: 'View', submenu: view },
    { role: 'windowMenu' },
  ];
  if (process.platform === 'darwin') template.unshift({ role: 'appMenu' });
  else template.unshift({ role: 'fileMenu' });
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---- calls from the renderer

ipcMain.on('data-port:request', (event) => {
  const window = BrowserWindow.fromWebContents(event.sender);
  if (window) connect(window);
});

ipcMain.handle('key:set', (_event, value: unknown) => {
  if (typeof value !== 'string' || value.trim() === '') return false;
  if (!safeStorage.isEncryptionAvailable()) return false;
  writeFileSync(keyFile(), safeStorage.encryptString(value.trim()), { mode: 0o600 });
  sendKey();
  return true;
});

// Seconds since the reader last touched the keyboard or pointer, anywhere on the machine.
ipcMain.handle('idle:seconds', () => powerMonitor.getSystemIdleTime());
ipcMain.handle('key:clear', () => {
  rmSync(keyFile(), { force: true });
  sendKey();
  return true;
});

ipcMain.on('page:show', (_event, url: string, rect: Rect, story: number | null) =>
  showPage(url, rect, typeof story === 'number' ? story : null),
);
ipcMain.on('page:hide', () => hidePage());
ipcMain.on('zoom:set', (_event, factor: unknown) => {
  if (typeof factor === 'number' && Number.isFinite(factor)) setZoom(factor);
});
ipcMain.on('page:close', () => closePage());
ipcMain.on('open-external', (_event, url: string) => {
  if (isWeb(url)) void shell.openExternal(url);
});

app.on('before-quit', () => {
  quitting = true;
  data?.kill();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

void app.whenReady().then(() => {
  // Run from the source tree, the app is Electron's own bundle and would wear its icon.
  if (process.platform === 'darwin' && !app.isPackaged) app.dock?.setIcon(iconPath);
  buildMenu();
  startData();
  createWindow();
  app.on('activate', () => {
    // A hidden window rendering a page for reader mode does not count as the app's window.
    if (!win) createWindow();
  });
});
