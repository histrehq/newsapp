import { DEFAULT_SECTIONS, sectionParts, type Story, type Topic } from '@shared/types';
import { DigestError } from './validate';

/** Where a story goes that fits none of the reader's sections. */
export const OTHER_TOPIC = 'Elsewhere';

export interface Section {
  name: string;
  /** What the reader says belongs under it; may be empty. */
  holds: string;
}

/** Reads the reader's sections: one to a line, "Name" or "Name: what belongs under it". */
export function parseSections(text: string): Section[] {
  const read = (source: string): Section[] => {
    const seen = new Set<string>();
    const out: Section[] = [];
    for (const line of source.split('\n')) {
      const [name, ...rest] = line.split(':');
      const { main, sub } = sectionParts(name.trim().replace(/^[-*]\s*/, ''));
      const section = { name: sub === null ? main : `${main} / ${sub}`, holds: rest.join(':').trim() };
      const key = section.name.toLowerCase();
      if (!section.name || key === OTHER_TOPIC.toLowerCase() || seen.has(key)) continue;
      seen.add(key);
      out.push(section);
    }
    return out;
  };
  const sections = read(text);
  return sections.length > 0 ? sections : read(DEFAULT_SECTIONS);
}

/** The instructions for sorting stories into the reader's own sections. */
export function topicsPrompt(sections: Section[]): string {
  const list = sections.map((s) => `- ${s.name}${s.holds ? `: ${s.holds}` : ''}`).join('\n');
  return `You sort news stories into the sections of one reader's paper. The sections are the reader's own and never change from one day to the next, so that the paper always has the same shape. You are given numbered story titles from Hacker News, each with its site. Reply with one JSON object and nothing else.

# The reader's sections, in the reader's order of interest

${list}

# Rules

- Put each story in exactly one section. Use the section names exactly as written above. Do not make new sections, and do not split or rename one.
- Choose by what the story is about, not by where it was published or its format. Where a story could go in two sections, choose the one listed first.
- A story that fits none of the sections goes in "${OTHER_TOPIC}". Do not stretch a section to hold it.
- A section with no story is left out.
- Go only by the titles given. Do not guess what an article says.

# Format

{"topics": [{"label": "${sections[0].name}", "stories": [3, 7, 12]}, {"label": "${OTHER_TOPIC}", "stories": [1, 5]}]}`;
}

/** The stories as the model sees them, numbered from 1 in the order of `stories`. */
export function renderStories(stories: Story[]): string {
  const site = (url: string | null): string => {
    try {
      return url ? new URL(url).hostname.replace(/^www\./, '') : 'news.ycombinator.com';
    } catch {
      return '';
    }
  };
  return `STORIES (${stories.length}):\n${stories.map((s, i) => `${i + 1}. ${s.title} (${site(s.url)})`).join('\n')}`;
}

/**
 * Checks the model's sorting against the stories and the sections it was given. Every story
 * ends up in exactly one section; a label that is not one of the reader's, and any story the
 * model left out, goes to "Elsewhere". Sections keep the reader's order, with "Elsewhere"
 * last; stories within a section are ordered by points.
 */
export function validateTopics(raw: unknown, stories: Story[], sections: Section[]): Topic[] {
  const given = (raw as { topics?: unknown })?.topics;
  if (!Array.isArray(given)) throw new DigestError('The reply has no list of sections.');
  const names = new Map(sections.map((s) => [s.name.toLowerCase(), s.name]));
  const points = new Map(stories.map((s) => [s.id, s.points]));
  const placed = new Set<number>();
  const groups = new Map<string, number[]>();
  const other: number[] = [];

  for (const entry of given) {
    const label = typeof entry?.label === 'string' ? entry.label.trim().replace(/[.:]$/, '').toLowerCase() : '';
    const name = names.get(label);
    const numbers: unknown[] = Array.isArray(entry?.stories) ? entry.stories : [];
    for (const n of numbers) {
      const index = typeof n === 'number' ? n : parseInt(String(n).replace(/^\D+/, ''), 10);
      const story = Number.isInteger(index) ? stories[index - 1] : undefined;
      if (!story || placed.has(story.id)) continue;
      placed.add(story.id);
      if (name) groups.set(name, [...(groups.get(name) ?? []), story.id]);
      else other.push(story.id);
    }
  }
  if (groups.size === 0) throw new DigestError('The reply put no story in one of the sections.');
  for (const s of stories) if (!placed.has(s.id)) other.push(s.id);

  const byPoints = (a: number, b: number): number => (points.get(b) ?? 0) - (points.get(a) ?? 0);
  const topics = sections.flatMap((s) => {
    const ids = groups.get(s.name);
    return ids ? [{ label: s.name, stories: ids.sort(byPoints) }] : [];
  });
  if (other.length > 0) topics.push({ label: OTHER_TOPIC, stories: other.sort(byPoints) });
  return topics;
}
