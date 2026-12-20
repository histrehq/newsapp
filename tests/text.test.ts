import { describe, expect, it } from 'vitest';
import { costOf, isPeak } from '../src/data/pricing';
import { renderThread } from '../src/data/prompt';
import { extractJson, htmlToText } from '../src/data/text';

describe('htmlToText', () => {
  it('keeps paragraphs, decodes entities and restores shortened links', () => {
    const html =
      'I&#x27;d say &gt; 5<p>See <a href="https://example.com/a/long/path" rel="nofollow">https://example.com/a/lo...</a> and <i>this</i>';
    expect(htmlToText(html)).toBe("I'd say > 5\n\nSee https://example.com/a/long/path and this");
  });
});

describe('extractJson', () => {
  it('reads an object wrapped in a code fence', () => {
    expect(extractJson('```json\n{"a": 1}\n```')).toEqual({ a: 1 });
  });
  it('throws when there is no object', () => {
    expect(() => extractJson('   ')).toThrow();
  });
});

describe('renderThread', () => {
  it('numbers comments from 1 and names the parent by number', () => {
    const story = { id: 1, kind: 'story', title: 'T', url: null, author: 'a', created: 0, points: 1, comments: 2, html: null, opened: null, seen: null, digest: 'none' as const, starred: false, skipped: false };
    const text = renderThread(
      story,
      [
        { id: 50, parent: 1, author: 'ann', created: 0, html: 'First', depth: 0 },
        { id: 70, parent: 50, author: 'bob', created: 0, html: 'Second', depth: 1 },
      ],
      '',
    );
    expect(text).toContain('#1 by ann\nFirst');
    expect(text).toContain('#2 by bob, reply to #1\nSecond');
  });
});

describe('pricing', () => {
  it('doubles the price in DeepSeek peak hours on weekdays, in UTC', () => {
    expect(isPeak(new Date('2026-12-21T02:00:00Z'))).toBe(true); // Monday
    expect(isPeak(new Date('2026-12-21T05:00:00Z'))).toBe(false);
    expect(isPeak(new Date('2026-12-20T02:00:00Z'))).toBe(false); // Sunday
  });
  it('prices cached input separately', () => {
    const offPeak = new Date('2026-12-20T12:00:00Z');
    expect(costOf('deepseek-flash', { input: 1_000_000, cached: 0, output: 0 }, offPeak)).toBeCloseTo(0.15);
    expect(costOf('deepseek-flash', { input: 1_000_000, cached: 1_000_000, output: 1_000_000 }, offPeak)).toBeCloseTo(0.603);
    expect(costOf('some-other-model', { input: 1, cached: 0, output: 1 }, offPeak)).toBeNull();
  });
});
