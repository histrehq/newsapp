// Shapes shared by the data process and the renderer. All times are UTC epoch seconds.

export type FeedId = 'top' | 'new' | 'best' | 'ask' | 'show';

export const FEEDS: { id: FeedId; label: string }[] = [
  { id: 'top', label: 'Top' },
  { id: 'new', label: 'New' },
  { id: 'best', label: 'Best' },
  { id: 'ask', label: 'Ask' },
  { id: 'show', label: 'Show' },
];


export type DigestState = 'none' | 'fresh' | 'stale';

export interface Story {
  id: number;
  kind: string;
  title: string;
  url: string | null;
  author: string;
  created: number;
  points: number;
  comments: number;
  /** Sanitised HTML of the story's own text (Ask HN and similar), or null. */
  html: string | null;
  /** When this thread was last opened, or null if never. */
  opened: number | null;
  /** The comment count shown when it was last opened. */
  seen: number | null;
  digest: DigestState;
  starred: boolean;
  /** Set aside by the reader without opening it. */
  skipped: boolean;
}

/** A story waits this long after it is posted, so that its discussion has had time to form. */
export const EDITION_LAG = 4 * 3600;
/** A story needs this many points to be taken into an edition. */
export const EDITION_FLOOR = 50;
/** A story that missed its own edition is carried by a later one once it has this many points, */
export const EDITION_LATE = 100;
/** for this long after it was posted. */
export const EDITION_REACH = 3 * 86_400;

export interface Topic {
  label: string;
  /** Story ids, in the order they are shown. */
  stories: number[];
}

/** A fixed set of stories grouped by topic. Once made it does not change. */
export interface Edition {
  id: number;
  created: number;
  /** When the edition was due, in seconds; for one made before deliveries, when it was made. */
  day: number;
  topics: Topic[];
}

export interface EditionInfo {
  /** The edition of one delivery. Null when it has not been made. */
  edition: Edition | null;
  /** The edition's stories with their current state, in display order. */
  stories: Story[];
  /** Whether this edition is being made now. */
  making: boolean;
}

export interface Comment {
  id: number;
  parent: number;
  author: string;
  created: number;
  /** Sanitised HTML. */
  html: string;
  depth: number;
}

export interface Thread {
  story: Story;
  /** Depth-first order, as the site shows them. */
  comments: Comment[];
  /** When the comments were last fetched. */
  fetched: number;
  /** When the thread was opened before this time, for marking new comments. */
  previouslyOpened: number | null;
}

/** How a finding is backed, as far as the comments show. */
export type Basis = 'first-hand' | 'sourced' | 'asserted';
export const BASES: Basis[] = ['first-hand', 'sourced', 'asserted'];

/** The shape of a stored digest. A digest stored in another shape is treated as absent. */
export const DIGEST_FORMAT = 2;

/** Something the thread knows that a reader could not have guessed from the title. */
export interface Finding {
  id: string;
  text: string;
  basis: Basis;
  /** It corrects the article or its title. */
  corrects: boolean;
  /** What a reply objected, in one sentence; empty when nobody contested it. */
  dispute: string;
  /** HN comment ids that state it, the clearest first. */
  comments: number[];
  /** Distinct commenters behind it. */
  people: number;
}

/** A paper, book, talk, tool or explanation the thread points to. */
export interface Pointer {
  id: string;
  text: string;
  /** Links found in the comments that offer it. */
  links: string[];
  comments: number[];
}

/** A set of comments on one subject, named and not otherwise summarised. */
export interface Group {
  id: string;
  label: string;
  /** One neutral sentence; empty for groups that are only named. */
  line: string;
  comments: number[];
  people: number;
}

export interface DigestBody {
  format: typeof DIGEST_FORMAT;
  /** Two or three sentences: what the story is and what the thread makes of it. */
  gist: string;
  /** At most a handful, the most valuable first. */
  findings: Finding[];
  deeper: Pointer[];
  /** Arguments a reader could have predicted from the title. */
  usual: Group[];
  /** Every other subject the comments touch. */
  rest: Group[];
  noContent: number[];
  notSummarised: number[];
  /** What the validator removed from the model's reply. */
  dropped: { findings: number; pointers: number; groups: number; ids: number };
}

export interface Digest extends DigestBody {
  root: number;
  /** Comments in the thread when it was distilled. */
  snapshotComments: number;
  people: number;
  created: number;
  model: string;
  promptVersion: string;
  tokensIn: number;
  tokensOut: number;
  tokensCached: number;
  /** US dollars, or null when the model's prices are not known. */
  cost: number | null;
  /** Ids of findings and pointers the reader marked as wrong. */
  flagged: string[];
}

export interface Estimate {
  comments: number;
  tokens: number;
  cost: number | null;
}

export type ArticleStatus = 'ok' | 'failed' | 'none';

export interface Article {
  story: number;
  url: string | null;
  status: ArticleStatus;
  title: string;
  byline: string;
  site: string;
  html: string;
  /** Why reader mode is not available, in words for the reader. */
  reason: string;
  fetched: number;
}

/** How a saved page was obtained: a plain request, a hidden browser, or the reader's own visit. */
export type PageSource = 'fetched' | 'rendered' | 'visited';

/** What is known about the whole page saved for a story. The HTML itself stays in the data process. */
export interface PageInfo {
  story: number;
  url: string;
  /** Where the page ended up after redirects. */
  finalUrl: string;
  source: PageSource;
  saved: number;
  /** Size of the HTML before compression. */
  bytes: number;
}

export interface SearchHit {
  kind: 'story' | 'comment' | 'article' | 'digest';
  root: number;
  /** The comment to jump to, for comment hits. */
  comment: number | null;
  title: string;
  author: string;
  created: number;
  /** Text with matches wrapped in <mark>; already escaped. */
  snippet: string;
  remote: boolean;
}

export type Thinking = 'none' | 'low' | 'high';

/**
 * Which threads are distilled before the reader opens them: every story of an edition as
 * soon as it is shown, only the story after the one being read, or none.
 */
export type Ahead = 'edition' | 'next' | 'off';

/**
 * What set a digest off: the thread was opened, the reader asked, it was the next story in
 * the list, or it was made ahead for an edition or for the front page.
 */
export type DistilWhy = 'opened' | 'asked' | 'ahead' | 'edition' | 'live';
/** The reasons that mean a digest was made before its thread was opened. */
export const MADE_AHEAD: readonly string[] = ['ahead', 'edition', 'live'];

/** One look at the live front page, from arriving to leaving it or the app. */
export interface LiveVisit {
  refreshes: number;
  /** Stories that a refresh brought onto the first page. */
  arrived: number;
  /** The lowest row that came into view. */
  deepest: number;
  /** Stories opened, with the row each was on. */
  opened: { id: number; rank: number }[];
  /** Stories of the current edition still unread when the visit began. */
  unread: number;
}

/**
 * What the event stream records. Everything the reader does is one row, kept on this
 * machine only, so that questions about how the app is used can be answered from it.
 */
export type EventKind =
  /** A visit to the live front page, with a start and an end. */
  | 'live'
  | 'live.refresh'
  | 'live.more'
  | 'app.start'
  | 'app.focus'
  | 'app.blur'
  /** No key or pointer for a while with the window in front: the clocks stop. */
  | 'app.idle'
  | 'app.active'
  | 'edition.show'
  | 'edition.ask'
  | 'edition.made'
  | 'story.open'
  /** One reading of a thread: seconds and scroll depth in each view. Kept up to date while open. */
  | 'story.read'
  | 'story.skip'
  | 'story.unskip'
  | 'story.unread'
  | 'story.star'
  | 'story.unstar'
  | 'view'
  | 'digest.ask'
  | 'digest.made'
  | 'digest.failed'
  | 'digest.sources'
  | 'digest.flag'
  | 'comment.jump'
  | 'article.mode'
  | 'link'
  | 'search'
  | 'search.open'
  | 'settings';

export interface EventRow {
  id: number;
  kind: EventKind;
  at: number;
  ended: number | null;
  story: number | null;
  data: Record<string, unknown>;
}

/**
 * The sections of an edition, one to a line, in the reader's order of interest. A line is a
 * short name, or a name and what belongs under it; the name is a heading, and what follows
 * the colon is where the precision goes. "AI / Models" puts "Models" under a heading "AI",
 * together with the other lines that begin "AI /". The starting list was drawn from a month of
 * HN stories with 40 points or more (2026-11-20 to 2026-12-20): each section held 5% to 14%
 * of them, so an edition of 40 has two to six stories in each.
 */
export const DEFAULT_SECTIONS = `AI / Models: new models, open weights, benchmarks, research papers, how models behave
AI / Tools: coding agents, harnesses, local inference, costs, building with AI
AI / Industry: the labs and chip makers as businesses, regulation, data centres, effects on work and life
Security: vulnerabilities, breaches, attacks, cryptography
Privacy: surveillance, internet law, digital rights, account bans, what platforms do to their users
Programming: languages, compilers, algorithms, developer tools, databases, networks, cloud, outages
Software: Linux, operating systems, desktops, browsers, apps, releases, the web platform, interface design
Hardware: chips, devices, electronics, things people built
Games and Retro: games, old machines, the history of computing
Science: physics, biology, health, space, mathematics
World: companies, markets, the economy, government, politics, world events
Culture: essays, ideas, history, art, people, curiosities`;

/** Splits a section's label into its heading and, if it has one, the part under it. */
export function sectionParts(label: string): { main: string; sub: string | null } {
  const at = label.indexOf('/');
  if (at < 0) return { main: label.trim(), sub: null };
  const main = label.slice(0, at).trim();
  const sub = label.slice(at + 1).trim();
  return main && sub ? { main, sub } : { main: main || sub, sub: null };
}

export interface Settings {
  sections: string;
  /** When the two editions of a day are due, as local HH:MM. */
  morningAt: string;
  eveningAt: string;
  autoDistil: boolean;
  distilAhead: Ahead;
  /** On the front page, this many stories from the top are distilled ahead; 0 is none. */
  distilLive: number;
  /** How many threads are distilled ahead at the same time. */
  distilAtOnce: number;
  autoDistilMin: number;
  /** Dollars the model may cost in any 24 hours; 0 is no limit. */
  dailyBudget: number;
  thinking: Thinking;
  model: string;
  fontSize: number;
}

export const DEFAULT_SETTINGS: Settings = {
  sections: DEFAULT_SECTIONS,
  morningAt: '07:00',
  eveningAt: '17:00',
  autoDistil: true,
  distilAhead: 'edition',
  distilLive: 10,
  distilAtOnce: 10,
  autoDistilMin: 40,
  dailyBudget: 1,
  thinking: 'high',
  model: 'deepseek-flash',
  fontSize: 16,
};

export interface Spend {
  runs: number;
  tokensIn: number;
  tokensOut: number;
  cost: number;
  /** The cost of the last 24 hours, which the daily budget is held against. */
  costDay: number;
}

export type View = 'digest' | 'original' | 'article';

/** One day of the record, for the dashboard. */
export interface DayStats {
  /** Seconds spent reading threads, by view. */
  reading: Record<View, number>;
  /** Threads read for a second or more. */
  threads: number;
  /** Looks at the live front page, and how many of them ended with no story opened. */
  visits: number;
  visitsEmpty: number;
  visitSeconds: number;
  refreshes: number;
  /** Dollars: digests made before their thread was opened, */
  costAhead: number;
  /** digests made when a thread was opened or the reader asked, */
  costOpened: number;
  /** and sorting editions into sections. */
  costSorting: number;
}

/** How far the reader got with one edition. `read` and `skipped` do not overlap. */
export interface EditionStats {
  id: number;
  /** When it was due, in seconds. */
  day: number;
  stories: number;
  read: number;
  skipped: number;
}

export interface SectionStats {
  label: string;
  stories: number;
  read: number;
  skipped: number;
}

export interface Stats {
  days: DayStats[];
  /** The editions due in the period, the oldest first. */
  editions: EditionStats[];
  /** The stories of those editions, by section, the largest first. */
  sections: SectionStats[];
  /** Threads distilled ahead in the period, and how many of them have been opened since. */
  aheadMade: number;
  aheadOpened: number;
}

/** Events the data process pushes to the renderer. */
export type DataEvent =
  | { type: 'feed'; feed: FeedId; stories: Story[]; fetched: number }
  | { type: 'feed-error'; feed: FeedId; message: string }
  | { type: 'thread'; id: number; thread: Thread }
  | { type: 'thread-error'; id: number; message: string }
  | { type: 'digest-progress'; id: number; phase: 'sending' | 'thinking' | 'writing'; chars: number }
  | { type: 'digest'; id: number; digest: Digest }
  | { type: 'digest-error'; id: number; message: string }
  | { type: 'edition'; id: number }
  | { type: 'edition-error'; message: string }
  | { type: 'article'; id: number; article: Article }
  | { type: 'key'; present: boolean }
  /** Distilling ahead: the threads at the model now, those in line, and why it stopped, if it did. */
  | { type: 'ahead'; running: number[]; waiting: number[]; note: string };

/** Calls the renderer can make on the data process. */
export interface DataApi {
  'feed.get': (feed: FeedId) => { stories: Story[]; fetched: number | null };
  'feed.refresh': (feed: FeedId) => void;
  'feed.more': (feed: FeedId, have: number) => Story[];
  'thread.open': (id: number) => Thread | null;
  'thread.refresh': (id: number) => void;
  'thread.view': (id: number, view: View) => void;
  'thread.lastView': (id: number) => View | null;
  'digest.get': (id: number) => Digest | null;
  'digest.estimate': (id: number) => Estimate;
  'digest.run': (id: number) => void;
  'digest.running': (id: number) => boolean;
  /** Distils the thread the reader is likely to open next, without marking it read. */
  'digest.ahead': (id: number) => void;
  'digest.flag': (id: number, statement: string, flagged: boolean) => void;
  /** `again` fetches the page once more, whatever is cached. */
  'article.get': (id: number, again?: boolean) => Article;
  'page.info': (id: number) => PageInfo | null;
  'search.local': (query: string) => SearchHit[];
  'search.remote': (query: string) => SearchHit[];
  'star.toggle': (id: number) => boolean;
  'story.skip': (id: number, skipped: boolean) => void;
  /** Forgets that a thread was opened, so that the story counts as unread again. */
  'story.unread': (id: number) => void;
  /**
   * An edition is named by when it was due and when the next one is, in seconds (UTC); the
   * data process has no idea of the reader's time zone or delivery times.
   */
  'edition.get': (due: number, next: number) => EditionInfo;
  /** `previous` is when the edition before was due. `replace` makes the edition again. */
  'edition.make': (due: number, next: number, previous: number, replace?: boolean) => void;
  /** For each of `ids` that an edition holds, when that edition was due. */
  'edition.of': (ids: number[]) => Record<number, number>;
  /** Usage kept on this machine only, such as a visit to the live front page. */
  /** Something with a length, such as a reading or a visit; `event.end` also keeps it up to date. */
  'event.start': (kind: EventKind, story: number | null, data: Record<string, unknown>) => number;
  'event.end': (id: number, data: Record<string, unknown>) => void;
  /** One thing the reader did. `story` is the story it concerns, if any. */
  'event.log': (kind: EventKind, story: number | null, data: Record<string, unknown>) => void;
  /** The newest events first, optionally of the kinds that start with `prefix`. */
  'event.recent': (limit: number, prefix?: string) => EventRow[];
  'settings.get': () => Settings;
  'settings.set': (patch: Partial<Settings>) => Settings;
  'spend.total': () => Spend;
  /**
   * The record added up by day. `bounds` are where the days begin and the last one ends, in
   * seconds (UTC), oldest first: the reader's own midnights, which the data process cannot know.
   */
  'stats.get': (bounds: number[]) => Stats;
  'key.present': () => boolean;
}

export type DataMethod = keyof DataApi;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
