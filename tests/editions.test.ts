import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { Store } from '../src/data/db';

const DAY = 86_400;

describe('editions', () => {
  it('finds an edition by the day it is for, not the day it was made', () => {
    const store = new Store(':memory:');
    const now = Math.floor(Date.now() / 1000);
    const today = store.saveEdition([{ label: 'A', stories: [1, 2] }], 'm', now);
    const earlier = store.saveEdition([{ label: 'B', stories: [2, 3] }], 'm', now - 3 * DAY);

    expect(store.editionFor(now - 100, now + 100)?.id).toBe(today);
    expect(store.editionFor(now - 3 * DAY - 100, now - 3 * DAY + 100)?.id).toBe(earlier);
    expect(store.editionFor(now - 2 * DAY, now - DAY)).toBeNull();
    // A story on two days' pages still counts as shown.
    expect([...store.inEditions([1, 2, 3, 4])].sort()).toEqual([1, 2, 3]);
    store.dropEdition(earlier);
    expect([...store.inEditions([1, 2, 3, 4])].sort()).toEqual([1, 2]);
    store.close();
  });
});

describe('spend', () => {
  it('reports the cost of the last 24 hours', () => {
    const store = new Store(':memory:');
    store.recordSpend(1, 'm', 100, 10, 0, 0.25, 'opened');
    store.recordSpend(2, 'm', 100, 10, 0, null, 'asked');
    expect(store.spend()).toMatchObject({ runs: 2, cost: 0.25, costDay: 0.25 });
    store.close();
  });

  it('works out what set off the requests of an earlier build', () => {
    const dir = mkdtempSync(join(tmpdir(), 'newsapp-test-'));
    const path = join(dir, 'old.db');
    const old = new Database(path);
    old.exec(`
      CREATE TABLE spend (at INTEGER NOT NULL, root INTEGER NOT NULL, model TEXT NOT NULL, tokens_in INTEGER NOT NULL,
        tokens_out INTEGER NOT NULL, tokens_cached INTEGER NOT NULL, cost REAL);
      CREATE TABLE event (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, at INTEGER NOT NULL, ended INTEGER,
        data TEXT NOT NULL, story INTEGER);
      INSERT INTO spend VALUES (1000, 0, 'm', 1, 1, 0, 0.01), (2000, 5, 'm', 1, 1, 0, 0.02),
        (3000, 5, 'm', 1, 1, 0, 0.03), (4000, 6, 'm', 1, 1, 0, 0.04);
      INSERT INTO event (kind, at, data, story) VALUES ('digest.made', 2001, '{"why":"ahead"}', 5),
        ('digest.made', 4000, '{"why":"asked"}', 6);
    `);
    old.close();
    const store = new Store(path);
    store.close();
    const after = new Database(path);
    const whys = (after.prepare('SELECT why FROM spend ORDER BY at').all() as { why: string }[]).map((r) => r.why);
    after.close();
    rmSync(dir, { recursive: true });
    // Sorting an edition; a digest made ahead; a reply that gave no digest; a digest asked for.
    expect(whys).toEqual(['sort', 'ahead', 'opened', 'asked']);
  });
});

describe('the dashboard figures', () => {
  it('adds the record up by day', () => {
    const store = new Store(':memory:');
    const now = Math.floor(Date.now() / 1000);
    store.recordSpend(7, 'm', 100, 10, 0, 0.02, 'edition');
    store.recordSpend(9, 'm', 100, 10, 0, 0.03, 'live');
    store.recordSpend(10, 'm', 100, 10, 0, 0.01, 'opened');
    store.recordSpend(0, 'm', 100, 10, 0, 0.005, 'sort');
    store.recordSpend(11, 'm', 100, 10, 0, null, 'asked');

    const visit = { refreshes: 0, arrived: 0, deepest: 0, opened: [], unread: 4 };
    const first = store.startEvent('live', null, visit);
    store.endEvent(first, { ...visit, refreshes: 3, deepest: 30 });
    const second = store.startEvent('live', null, visit);
    store.endEvent(second, { ...visit, refreshes: 1, opened: [{ id: 9, rank: 2 }] });
    // A visit never closed, as after a crash, still counts as a visit.
    store.startEvent('live', null, visit);

    const reading = store.startEvent('story.read', 7, { total: 0 });
    store.endEvent(reading, { seconds: { digest: 30, original: 12, article: 0 }, total: 42 });
    // Opened and left at once: no time, so not a thread read.
    store.startEvent('story.read', 8, { seconds: { digest: 0, original: 0, article: 0 }, total: 0 });

    store.logEvent('digest.made', 7, { why: 'edition' });
    store.logEvent('digest.made', 9, { why: 'live' });
    store.logEvent('digest.made', 10, { why: 'opened' });
    store.visit(7, 5);
    store.saveEdition([{ label: 'A', stories: [7, 8] }, { label: 'B', stories: [9] }], 'm', now);
    store.setSkip(8, true);

    const stats = store.stats([now - DAY - 100, now - 100, now + 100]);
    expect(stats.days[0]).toMatchObject({ threads: 0, visits: 0, costAhead: 0 });
    const today = stats.days[1];
    expect(today).toMatchObject({ threads: 1, visits: 3, visitsEmpty: 2, refreshes: 4, costOpened: 0.01, costSorting: 0.005 });
    expect(today.costAhead).toBeCloseTo(0.05);
    expect(today.reading).toEqual({ digest: 30, original: 12, article: 0 });
    expect(stats.editions).toMatchObject([{ stories: 3, read: 1, skipped: 1 }]);
    expect(stats.sections).toEqual([
      { label: 'A', stories: 2, read: 1, skipped: 1 },
      { label: 'B', stories: 1, read: 0, skipped: 0 },
    ]);
    expect(stats).toMatchObject({ aheadMade: 2, aheadOpened: 1 });
    store.close();
  });
});

describe('settings', () => {
  it('reads the on-or-off setting of an earlier build as the new choice', () => {
    const store = new Store(':memory:');
    expect(store.settings().distilAhead).toBe('edition');
    store.saveSettings({ distilAhead: false as never });
    expect(store.settings().distilAhead).toBe('off');
    store.saveSettings({ distilAhead: true as never });
    expect(store.settings().distilAhead).toBe('edition');
    store.saveSettings({ distilAhead: 'next' });
    expect(store.settings().distilAhead).toBe('next');
    store.close();
  });
});

describe('the event stream', () => {
  it('keeps what was done, newest first, and finds it by kind', () => {
    const store = new Store(':memory:');
    store.logEvent('story.open', 7, { from: 'edition', row: 2 });
    const reading = store.startEvent('story.read', 7, { total: 0 });
    store.endEvent(reading, { total: 42 });
    store.logEvent('search', null, { query: 'sqlite' });
    const all = store.recentEvents(10);
    expect(all.map((e) => e.kind)).toEqual(['search', 'story.read', 'story.open']);
    expect(all[1]).toMatchObject({ story: 7, data: { total: 42 } });
    expect(all[1].ended).not.toBeNull();
    expect(store.recentEvents(10, 'story.').map((e) => e.kind)).toEqual(['story.read', 'story.open']);
    store.close();
  });
});
