import { describe, expect, it } from 'vitest';
import { Store } from '../src/data/db';

const html = (word: string): string => `<html><body>${`<p>${word} é ✓</p>`.repeat(200)}</body></html>`;

describe('saved pages', () => {
  it('keeps the whole page and gives it back unchanged', () => {
    const store = new Store(':memory:');
    expect(store.pageInfo(7)).toBeNull();
    expect(store.savePage(7, 'https://example.com/a', 'https://example.com/a/', 'fetched', html('one'))).toBe(true);
    expect(store.pageHtml(7)).toBe(html('one'));
    expect(store.pageInfo(7)).toMatchObject({
      story: 7,
      url: 'https://example.com/a',
      finalUrl: 'https://example.com/a/',
      source: 'fetched',
      bytes: Buffer.byteLength(html('one')),
    });
    store.close();
  });

  it('does not replace a page with one from a worse source', () => {
    const store = new Store(':memory:');
    store.savePage(7, 'https://example.com/a', 'https://example.com/a', 'visited', html('seen'));
    expect(store.savePage(7, 'https://example.com/a', 'https://example.com/a', 'fetched', html('plain'))).toBe(false);
    expect(store.savePage(7, 'https://example.com/a', 'https://example.com/a', 'rendered', html('hidden'))).toBe(false);
    expect(store.pageHtml(7)).toBe(html('seen'));
    expect(store.savePage(7, 'https://example.com/a', 'https://example.com/a', 'visited', html('seen again'))).toBe(true);
    expect(store.pageHtml(7)).toBe(html('seen again'));
    store.close();
  });

  it('replaces a page saved for another address', () => {
    const store = new Store(':memory:');
    store.savePage(7, 'https://example.com/old', 'https://example.com/old', 'visited', html('old'));
    expect(store.savePage(7, 'https://example.com/new', 'https://example.com/new', 'fetched', html('new'))).toBe(true);
    expect(store.pageInfo(7)?.source).toBe('fetched');
    store.close();
  });
});
