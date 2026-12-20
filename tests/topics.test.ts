import { describe, expect, it } from 'vitest';
import { sectionParts, type Story } from '@shared/types';
import { OTHER_TOPIC, parseSections, renderStories, topicsPrompt, validateTopics } from '../src/data/topics';

const story = (id: number, points: number, title = `Story ${id}`): Story => ({
  id,
  kind: 'story',
  title,
  url: `https://www.example.com/${id}`,
  author: 'a',
  created: 0,
  points,
  comments: 0,
  html: null,
  opened: null,
  seen: null,
  digest: 'none',
  starred: false,
  skipped: false,
});

const stories = [story(101, 10), story(102, 500), story(103, 30), story(104, 40), story(105, 5)];

describe('renderStories', () => {
  it('numbers stories from 1 and gives the site', () => {
    expect(renderStories(stories)).toContain('STORIES (5):\n1. Story 101 (example.com)\n2. Story 102 (example.com)');
  });
});

const sections = parseSections('Big: large things\nSmall\n- Empty\nElsewhere\nsmall');

describe('parseSections', () => {
  it('reads names and what belongs under them, without repeats or the catch-all', () => {
    expect(sections).toEqual([
      { name: 'Big', holds: 'large things' },
      { name: 'Small', holds: '' },
      { name: 'Empty', holds: '' },
    ]);
  });

  it('reads a heading and the part under it, however the slash is spaced', () => {
    expect(parseSections('AI/Models: new models\nAI /  Tools\n/ Odd').map((s) => s.name)).toEqual([
      'AI / Models',
      'AI / Tools',
      'Odd',
    ]);
    expect(sectionParts('AI / Models')).toEqual({ main: 'AI', sub: 'Models' });
    expect(sectionParts('Science')).toEqual({ main: 'Science', sub: null });
  });

  it('falls back on the usual sections when none are given', () => {
    expect(parseSections('  \n').length).toBeGreaterThan(3);
  });

  it('lists the sections in the instructions', () => {
    expect(topicsPrompt(sections)).toContain('- Big: large things\n- Small\n- Empty');
  });
});

describe('validateTopics', () => {
  it("keeps the reader's order of sections, and orders stories by points", () => {
    const topics = validateTopics(
      { topics: [{ label: 'small', stories: [1, 3] }, { label: 'Big.', stories: [4, 2] }] },
      stories,
      sections,
    );
    expect(topics.map((t) => t.label)).toEqual(['Big', 'Small', OTHER_TOPIC]);
    expect(topics[0].stories).toEqual([102, 104]);
    expect(topics[1].stories).toEqual([103, 101]);
    expect(topics[2].stories).toEqual([105]);
  });

  it('sends a section the reader does not have, and stories left out, elsewhere', () => {
    const topics = validateTopics(
      { topics: [{ label: 'Big', stories: [1] }, { label: 'Invented', stories: [2, 99] }] },
      stories,
      sections,
    );
    expect(topics).toEqual([
      { label: 'Big', stories: [101] },
      { label: OTHER_TOPIC, stories: [102, 104, 103, 105] },
    ]);
  });

  it('keeps a story in the first section that names it', () => {
    const topics = validateTopics(
      { topics: [{ label: 'Big', stories: [1, 2] }, { label: 'Small', stories: [2, 3, 4, '#5'] }] },
      stories,
      sections,
    );
    expect(topics.find((t) => t.label === 'Big')?.stories).toEqual([102, 101]);
    expect(topics.find((t) => t.label === 'Small')?.stories).toEqual([104, 103, 105]);
  });

  it('refuses a reply that uses none of the sections', () => {
    expect(() => validateTopics({ topics: [] }, stories, sections)).toThrow();
    expect(() => validateTopics({ topics: [{ label: 'Invented', stories: [1] }] }, stories, sections)).toThrow();
    expect(() => validateTopics({}, stories, sections)).toThrow();
  });
});
