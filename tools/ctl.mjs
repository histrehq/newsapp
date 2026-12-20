#!/usr/bin/env node
// Looks at and drives the running app over the Chrome DevTools Protocol. The app listens on
// 127.0.0.1:9333 whenever it runs from the source tree (see src/main/index.ts).
//
//   node tools/ctl.mjs state                       what the window is showing
//   node tools/ctl.mjs shot [file.png]             screenshot of the live window
//   node tools/ctl.mjs call <method> [json args]   a data-process call, e.g. call digest.get 123
//   node tools/ctl.mjs eval '<expression>'         evaluate in the page; `app` is the UI state
//   node tools/ctl.mjs press <key> [key...]        key presses, e.g. press j j Enter
//   node tools/ctl.mjs click '<css selector>'
//   node tools/ctl.mjs wait '<css selector>' [ms]
//   node tools/ctl.mjs slot [editions ago]         show an edition; 0 is the latest due
//   node tools/ctl.mjs open <story id> [digest|original|article]
//   node tools/ctl.mjs distil <story id>           run the model on a thread and wait for it
//   node tools/ctl.mjs edition [--replace]         make the edition shown and wait for it; with
//                                                  --replace, make it again
//   node tools/ctl.mjs text ['<css selector>']     visible text of the thread pane, or of a selector

import { writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const port = process.env.NEWSAPP_DEBUG_PORT ?? '9333';
const [command, ...args] = process.argv.slice(2);
if (!command) {
  console.error('usage: node tools/ctl.mjs <state|shot|call|eval|press|click|wait|slot|open|distil|edition|text> …');
  process.exit(2);
}

let browser;
try {
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
} catch {
  console.error(`The app is not reachable on port ${port}. Start it with \`npm run dev\`.`);
  process.exit(1);
}
const pages = browser.contexts().flatMap((context) => context.pages());
const page = (
  await Promise.all(pages.map(async (p) => ((await p.evaluate(() => 'newsapp' in window).catch(() => false)) ? p : null)))
).find(Boolean);
if (!page) {
  console.error('The app is running but its window was not found.');
  process.exit(1);
}

const print = (value) => console.log(typeof value === 'string' ? value : JSON.stringify(value, null, 2));
const parse = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};
/** Runs `start` in the page and resolves with the first data-process event that `done` accepts. */
const untilEvent = (start, done, input, timeoutMs = 15 * 60_000) =>
  page.evaluate(
    ({ start, done, input, timeoutMs }) =>
      new Promise((resolve) => {
        const accept = new Function('event', 'input', `return (${done})(event, input)`);
        const timer = setTimeout(() => resolve({ type: 'timeout' }), timeoutMs);
        const off = window.newsapp.on((event) => {
          if (!accept(event, input)) return;
          clearTimeout(timer);
          off();
          resolve(event);
        });
        new Function('input', `return (${start})(input)`)(input);
      }),
    { start: start.toString(), done: done.toString(), input, timeoutMs },
  );

const commands = {
  async state() {
    print(
      await page.evaluate(() => {
        const app = window.__app;
        const story = app.openStory;
        return {
          mode: app.mode,
          slot: { ago: app.slotAgo, part: app.slot.part, due: new Date(app.slot.at * 1000).toString() },
          stories: app.stories.length,
          cursor: app.cursor,
          open: story ? { id: story.id, title: story.title, comments: story.comments } : null,
          view: app.view,
          threadLoaded: app.thread ? app.thread.comments.length : null,
          digest: app.digest
            ? { gist: app.digest.gist, findings: app.digest.findings.length, prompt: app.digest.promptVersion, created: app.digest.created }
            : null,
          distilling: app.distilling,
          digestError: app.digestError || null,
          edition: app.edition
            ? { id: app.edition.id, created: app.edition.created, topics: app.edition.topics.map((t) => `${t.label} (${t.stories.length})`) }
            : null,
          editionMaking: app.editionMaking,
          editionError: app.editionError || null,
          overlay: app.overlay,
          keyPresent: app.keyPresent,
          settings: app.settings,
        };
      }),
    );
  },
  async shot() {
    const file = args[0] ?? 'newsapp.png';
    // Asked of the browser directly: Playwright's own screenshot crops a zoomed window.
    const session = await page.context().newCDPSession(page);
    const { data } = await session.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(file, Buffer.from(data, 'base64'));
    print(file);
  },
  async call() {
    const [method, ...rest] = args;
    print(await page.evaluate(({ method, rest }) => window.newsapp.call(method, ...rest), { method, rest: rest.map(parse) }));
  },
  async eval() {
    print(await page.evaluate((source) => new Function('app', `return (${source})`)(window.__app), args.join(' ')));
  },
  async press() {
    for (const key of args) {
      await page.keyboard.press(key);
      await page.waitForTimeout(80);
    }
  },
  async click() {
    await page.click(args[0], { timeout: 5000 });
  },
  async wait() {
    await page.waitForSelector(args[0], { timeout: Number(args[1] ?? 30_000) });
  },
  async slot() {
    await page.evaluate((ago) => window.__app.showSlot(ago), Number(args[0] ?? 0));
    await commands.state();
  },
  async open() {
    const id = Number(args[0]);
    await page.evaluate((storyId) => window.__app.open(storyId), id);
    await page.waitForFunction((storyId) => window.__app.thread?.story.id === storyId, id, { timeout: 60_000 });
    if (args[1]) await page.evaluate((view) => window.__app.setView(view), args[1]);
    await commands.state();
  },
  async distil() {
    const id = Number(args[0]);
    await page.evaluate((storyId) => window.__app.open(storyId), id);
    await page.waitForFunction((storyId) => window.__app.thread?.story.id === storyId, id, { timeout: 60_000 });
    const started = Date.now();
    const event = await untilEvent(
      (storyId) => window.__app.distil(),
      (e, storyId) => (e.type === 'digest' || e.type === 'digest-error') && e.id === storyId,
      id,
    );
    if (event.type !== 'digest') return print(event);
    const d = event.digest;
    print({
      seconds: Math.round((Date.now() - started) / 1000),
      tokensIn: d.tokensIn,
      tokensOut: d.tokensOut,
      cost: d.cost,
      findings: d.findings.length,
      deeper: d.deeper.length,
      usual: d.usual.length,
      rest: d.rest.length,
      noContent: d.noContent.length,
      notSummarised: d.notSummarised.length,
    });
  },
  async edition() {
    const event = await untilEvent(
      (replace) => window.__app.makeEdition(replace),
      (e) => e.type === 'edition' || e.type === 'edition-error',
      args.includes('--replace'),
      5 * 60_000,
    );
    if (event.type !== 'edition') return print(event);
    await page.waitForFunction((id) => window.__app.edition?.id === id, event.id, { timeout: 10_000 });
    await commands.state();
  },
  async text() {
    print(await page.evaluate((selector) => document.querySelector(selector)?.innerText ?? null, args[0] ?? 'main'));
  },
};

const run = commands[command];
if (!run) {
  console.error(`Unknown command: ${command}`);
  process.exit(2);
}
try {
  await run();
} finally {
  // Disconnects from the app; it keeps running.
  await browser.close();
}
