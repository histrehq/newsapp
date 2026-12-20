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
    store.recordSpend(1, 'm', 100, 10, 0, 0.25);
    store.recordSpend(2, 'm', 100, 10, 0, null);
    expect(store.spend()).toMatchObject({ runs: 2, cost: 0.25, costDay: 0.25 });
    store.close();
  });
});

describe('front page visits', () => {
  it('adds up what the visits recorded', () => {
    const store = new Store(':memory:');
    const visit = { refreshes: 0, arrived: 0, deepest: 0, opened: [], unread: 4 };
    const first = store.startEvent('live', null, visit);
    store.endEvent(first, { ...visit, refreshes: 3, deepest: 30 });
    const second = store.startEvent('live', null, visit);
    store.endEvent(second, { ...visit, refreshes: 1, opened: [{ id: 9, rank: 2 }] });
    // A visit never closed, as after a crash, still counts as a visit.
    store.startEvent('live', null, visit);
    expect(store.liveStats(0)).toMatchObject({ visits: 3, refreshes: 4, opened: 1, empty: 2 });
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
