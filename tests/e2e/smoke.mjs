// Drives the built app through its main views against live Hacker News, with a stand-in
// for the model, and saves a screenshot of each. Run `npm run build` first.
//
//   node tests/e2e/smoke.mjs [output directory]

import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron } from 'playwright-core';

const out = resolve(process.argv[2] ?? 'test-results');
mkdirSync(out, { recursive: true });
const userData = process.env.NEWSAPP_USER_DATA ?? mkdtempSync(join(tmpdir(), 'newsapp-smoke-'));
const scheme = process.env.SCHEME === 'dark' ? 'dark' : 'light';

const app = await electron.launch({
  args: ['.'],
  cwd: resolve(import.meta.dirname, '../..'),
  env: { ...process.env, NEWSAPP_USER_DATA: userData, NEWSAPP_FAKE_MODEL: '1' },
});
const problems = [];
const page = await app.firstWindow();
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text()}`);
});
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
await page.emulateMedia({ colorScheme: scheme });

const shot = async (name) => {
  await page.waitForTimeout(350);
  await page.screenshot({ path: join(out, `${name}-${scheme}.png`) });
  console.log(`shot ${name}`);
};
const time = async (label, work) => {
  const t = performance.now();
  await work();
  console.log(`${label}: ${Math.round(performance.now() - t)} ms`);
};

// The edition most recently due is made without being asked.
await time('edition made', () => page.waitForSelector('.row', { timeout: 60_000 }));
await shot('1-today');

// Open the story with the most comments on the first page, for a real thread.
const busiest = await page.evaluate(() => {
  const rows = [...document.querySelectorAll('.row')];
  const count = (r) => Number(/(\d+) comments/.exec(r.textContent)?.[1] ?? 0);
  return rows.sort((a, b) => count(b) - count(a))[0].dataset.id;
});
await page.click(`.row[data-id="${busiest}"]`);
await time('thread shown', () => page.waitForSelector('.digest, .start', { timeout: 60_000 }));
await time('digest shown', () => page.waitForSelector('.digest .finding', { timeout: 60_000 }));
await shot('2-digest');

await page.click('.digest .finding .pick');
await page.waitForSelector('aside ol li');
await shot('3-digest-sources');

await page.keyboard.press('Escape');
await page.click('.digest .usual .pick');
await page.waitForSelector('aside ol li');
await shot('4-digest-usual');

await page.keyboard.press('Escape');
await page.keyboard.press('2');
await page.waitForSelector('article.c');
await shot('6-original');
const comments = await page.evaluate(() => document.querySelectorAll('article.c').length);
console.log(`comment elements in the DOM: ${comments}`);
await page.keyboard.press('n');
await page.waitForTimeout(250);
await page.keyboard.press('n');
await page.waitForTimeout(250);
await page.keyboard.press('n');
await shot('7-original-next');

await page.keyboard.press('3');
await page.waitForSelector('.prose, .failed, .loading', { timeout: 30_000 });
await page.waitForSelector('.prose, .failed', { timeout: 30_000 }).catch(() => undefined);
await shot('8-article');

await page.keyboard.press('/');
await page.fill('.panel input', 'the');
await page.waitForSelector('.hit', { timeout: 10_000 }).catch(() => undefined);
await shot('9-search');
await page.keyboard.press('Escape');

await page.keyboard.press(',');
await page.waitForSelector('.panel h2');
await shot('10-settings');
await page.keyboard.press('Escape');

// Skip the story after the open one.
await page.keyboard.press('j');
await page.keyboard.press('x');
await page.waitForSelector('.row.skipped');
await shot('11-skipped');

// An earlier edition does not exist until it is asked for.
await page.keyboard.press('[');
await page.waitForSelector('.next.bare .btn');
await shot('12-earlier-unmade');
await page.click('.next.bare .btn');
await time('earlier edition made', () => page.waitForSelector('.row', { timeout: 60_000 }));
await shot('13-earlier');
await page.keyboard.press(']');
await page.waitForSelector('.row.skipped');

// The front page as it is now, and the record of the visit.
await page.keyboard.press('l');
await page.waitForSelector('.row.ranked', { timeout: 30_000 });
await page.keyboard.press('Shift+R');
await page.waitForTimeout(1500);
await shot('13b-front-page');
await page.keyboard.press('l');
await page.waitForSelector('.row.skipped');
const now = Math.floor(Date.now() / 1000);
const stats = await page.evaluate((bounds) => window.newsapp.call('stats.get', bounds), [now - 86_400, now + 60]);
const visits = stats.days[0];
console.log(`the day's figures: ${JSON.stringify(visits)}`);
if (visits.visits !== 1 || visits.refreshes !== 1) problems.push(`visit not recorded as expected: ${JSON.stringify(visits)}`);
// The edition's digests are made ahead, without a story being opened.
console.log(`digests made ahead: ${stats.aheadMade}, cost ${visits.costAhead}`);
if (stats.aheadMade < 3 || !(visits.costAhead > 0)) problems.push('digests were not made ahead of reading');

await page.keyboard.press('d');
await page.waitForSelector('.panel .chart svg path, .panel .chart svg rect');
await shot('13c-dashboard');
await page.keyboard.press('Escape');

// The record of what was done so far.
const events = await page.evaluate(() => window.newsapp.call('event.recent', 500));
const kinds = {};
for (const e of events) kinds[e.kind] = (kinds[e.kind] ?? 0) + 1;
console.log(`events: ${JSON.stringify(kinds)}`);
for (const kind of ['app.start', 'edition.show', 'edition.made', 'story.open', 'story.read', 'story.skip', 'view', 'live', 'live.refresh', 'digest.made']) {
  if (!kinds[kind]) problems.push(`no ${kind} event was recorded`);
}
const read = events.filter((e) => e.kind === 'story.read').at(-1);
console.log(`first reading: ${JSON.stringify(read?.data)}`);
if (!read || !(read.data.total > 0) || read.story === null) problems.push('the first reading has no time recorded');

await page.keyboard.press(',');
await page.waitForSelector('.panel h2');
await shot('14-settings');
await page.keyboard.press('Escape');

// The menu's size commands and the Text size setting are one thing: the window's zoom.
const menu = (label) =>
  app.evaluate(({ Menu }, wanted) => {
    const view = Menu.getApplicationMenu().items.find((i) => i.label === 'View');
    view.submenu.items.find((i) => i.label === wanted).click();
  }, label);
const zoom = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.isVisible()).webContents.getZoomFactor());
await menu('Bigger Text');
await page.waitForFunction(() => window.__app.settings.fontSize === 17, null, { timeout: 5000 }).catch(() => problems.push('Bigger Text did not change the text size'));
await page.waitForTimeout(200);
if (Math.abs((await zoom()) - 17 / 16) > 0.001) problems.push(`the window is not drawn at the text size: zoom ${await zoom()}`);
await menu('Default Text Size');
await page.waitForFunction(() => window.__app.settings.fontSize === 16, null, { timeout: 5000 }).catch(() => problems.push('Default Text Size did not restore the text size'));

await app.close();

// Without a connection the same profile still shows what it has.
const offline = await electron.launch({
  args: ['.'],
  cwd: resolve(import.meta.dirname, '../..'),
  env: { ...process.env, NEWSAPP_USER_DATA: userData, NEWSAPP_FAKE_MODEL: '1', NEWSAPP_OFFLINE: '1' },
});
const page2 = await offline.firstWindow();
page2.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') problems.push(`offline ${m.type()}: ${m.text()}`);
});
page2.on('pageerror', (e) => problems.push(`offline pageerror: ${e.message}`));
await page2.emulateMedia({ colorScheme: scheme });
await page2.waitForSelector('.row', { timeout: 15_000 });
await page2.click(`.row[data-id="${busiest}"]`);
// The thread reopens in the view last used; wait for it before asking for the digest.
await page2.waitForFunction(() => window.__app.thread !== null, null, { timeout: 15_000 });
await page2.keyboard.press('1');
await page2.waitForSelector('.digest .finding', { timeout: 15_000 });
await page2.waitForTimeout(350);
await page2.screenshot({ path: join(out, `15-offline-${scheme}.png`) });
console.log('shot 15-offline');
await page2.keyboard.press('2');
await page2.waitForSelector('article.c', { timeout: 15_000 });
await page2.keyboard.press('[');
await page2.waitForSelector('.row', { timeout: 15_000 });
await offline.close();

console.log(problems.length ? `problems:\n${problems.join('\n')}` : 'no console errors');
