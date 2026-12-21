import {
  DEFAULT_SETTINGS,
  EDITION_LAG,
  type Article,
  type DataEvent,
  type Digest,
  type Edition,
  type EventKind,
  type LiveVisit,
  type EditionInfo,
  type Settings,
  type Story,
  type Thread,
  type View,
} from '@shared/types';

import { EDITION_DAYS, editionSlots, type Slot } from './format';

const api = window.newsapp;

/** The comments shown beside the digest: the sources of one finding or of a group. */
export interface Sources {
  heading: string;
  /** The finding's or pointer's text, set in the reading face; empty for groups. */
  statement: string;
  ids: number[];
}

function visitData({ id: _id, ...data }: LiveVisit & { id: number | null }): Record<string, unknown> {
  return { ...data, opened: [...data.opened] };
}

/** How often, in seconds, the clocks are checked and what is open is written down. */
const BEAT = 15;
/** After this many seconds with no key or pointer, the reader is taken to be away. */
const IDLE_AFTER = 120;
/** The text size the app is drawn for, in pixels, and the sizes the reader may choose. */
const BASE_TEXT = 16;
export const MIN_TEXT = 14;
export const MAX_TEXT = 22;

class AppState {
  /** The edition shown, counted back from the one most recently due. */
  slotAgo = $state(0);
  /** The edition shown; its stories are in `stories`. Null until it is made. */
  edition = $state.raw<Edition | null>(null);
  editionMaking = $state(false);
  editionError = $state('');
  /** The time deliveries are worked out from; brought up to date as they fall due. */
  clock = $state(Date.now());
  /** The delivery last started without being asked, so that a failure is not retried. */
  private autoMade = 0;
  private slotRequest = 0;
  private dueTimer: ReturnType<typeof setTimeout> | undefined;

  /** The list pane shows an edition, or the front page as it is now. */
  mode = $state<'edition' | 'live'>('edition');
  liveLoading = $state(false);
  liveError = $state('');
  /** When the front page was last fetched, in seconds. */
  liveFetched = $state<number | null>(null);
  /** How many rows of the front page are shown. */
  liveShown = $state(30);
  /** For the front page's stories that an edition holds, when that edition was due. */
  liveIn = $state.raw<Record<number, number>>({});
  /** The visit to the front page being recorded. */
  private visit: (LiveVisit & { id: number | null }) | null = null;
  /** The thread being read: time and scroll depth in each view, written when it is left. */
  private reading: {
    id: number;
    /** Its row in the event stream, once that exists. */
    row: number | null;
    /** Where it was opened from. */
    from: string;
    view: View;
    /** When the current stretch began, in ms; 0 while the window is away. */
    since: number;
    seconds: Record<View, number>;
    scroll: Record<View, number>;
  } | null = null;
  stories = $state.raw<Story[]>([]);
  /** The story under the keyboard cursor. */
  cursor = $state<number | null>(null);
  /** The cursor is drawn once the keyboard has moved it; until then only the open story is marked. */
  cursorShown = $state(false);
  /** Distilling ahead: the threads at the model now, those in line, and why it stopped, if it did. */
  ahead = $state.raw<{ running: number[]; waiting: number[]; note: string }>({ running: [], waiting: [], note: '' });

  openId = $state<number | null>(null);
  thread = $state.raw<Thread | null>(null);
  threadLoading = $state(false);
  threadError = $state('');
  view = $state<View>('original');

  digest = $state.raw<Digest | null>(null);
  distilling = $state<{ phase: 'sending' | 'thinking' | 'writing'; chars: number; since: number } | null>(null);
  digestError = $state('');
  selectedStatement = $state<string | null>(null);
  sources = $state.raw<Sources | null>(null);
  hideNoContent = $state(false);

  article = $state.raw<Article | null>(null);
  articleLoading = $state(false);
  articleMode = $state<'reader' | 'original'>('reader');

  /** A request to show one comment in the original view. `n` makes repeats distinct. */
  jump = $state.raw<{ comment: number; n: number } | null>(null);
  /** Set by the original view: moves to the next or previous top-level comment. */
  stepComment: ((direction: 1 | -1) => void) | null = null;

  overlay = $state<'search' | 'settings' | 'dashboard' | null>(null);
  settings = $state<Settings>({ ...DEFAULT_SETTINGS });
  keyPresent = $state(false);

  get openStory(): Story | null {
    return this.thread?.story ?? this.stories.find((s) => s.id === this.openId) ?? null;
  }

  async init(): Promise<void> {
    api.on((event) => this.handle(event));
    this.settings = await api.call('settings.get');
    api.setZoom(this.settings.fontSize / BASE_TEXT);
    api.onTextSize((step) => this.stepTextSize(step));
    this.keyPresent = await api.call('key.present');
    this.track('app.start', null, { online: navigator.onLine });
    api.onActive((active) => (active ? this.windowShown() : this.windowHidden()));
    setInterval(() => void this.beat(), BEAT * 1000);
    await this.showSlot(0);
    this.armDue();
  }

  // ---- the event stream: everything the reader does, kept on this machine only

  track(kind: EventKind, story: number | null = null, data: Record<string, unknown> = {}): void {
    void api.call('event.log', kind, story, data);
  }

  /** Whether the clocks run: the window is in front and the reader has touched something lately. */
  private get present(): boolean {
    return !this.away && !this.idle;
  }

  private startReading(id: number): void {
    this.endReading();
    const zero = (): Record<View, number> => ({ digest: 0, original: 0, article: 0 });
    const reading = {
      id,
      row: null as number | null,
      from: this.mode,
      view: this.view,
      since: this.present ? Date.now() : 0,
      seconds: zero(),
      scroll: zero(),
    };
    this.reading = reading;
    void api.call('event.start', 'story.read', id, this.readingData(reading)).then((row) => {
      reading.row = row;
      // Left before the row existed: write what was read now.
      if (this.reading !== reading) void api.call('event.end', row, this.readingData(reading));
    });
  }

  private readingData(r: NonNullable<AppState['reading']>): Record<string, unknown> {
    const round = (v: Record<View, number>, places: number): Record<string, number> =>
      Object.fromEntries(Object.entries(v).map(([k, n]) => [k, Math.round(n * places) / places]));
    return {
      seconds: round(r.seconds, 1),
      total: Math.round(r.seconds.digest + r.seconds.original + r.seconds.article),
      scroll: round(r.scroll, 100),
      from: r.from,
    };
  }

  /** Adds the stretch just read to its view's total. */
  private lap(): void {
    const r = this.reading;
    if (!r || r.since === 0) return;
    r.seconds[r.view] += (Date.now() - r.since) / 1000;
    r.since = Date.now();
  }

  /** Stops or restarts the clocks as the reader leaves or returns. */
  private setClocks(): void {
    this.lap();
    if (this.reading) this.reading.since = this.present ? Date.now() : 0;
  }

  private endReading(): void {
    const r = this.reading;
    if (!r) return;
    this.lap();
    this.reading = null;
    if (r.row !== null) void api.call('event.end', r.row, this.readingData(r));
  }

  /**
   * Every few seconds: notice a reader who has stopped touching anything, and write the
   * reading and the visit so far, so that little is lost if the app is closed abruptly.
   */
  private async beat(): Promise<void> {
    const untouched = await api.idleSeconds().catch(() => 0);
    if (!this.away && untouched >= IDLE_AFTER !== this.idle) {
      // Going idle, the untouched stretch is not reading time: stop the clock where it began.
      if (!this.idle && this.reading && this.reading.since !== 0) {
        this.reading.since = Math.min(Date.now(), this.reading.since + untouched * 1000);
      }
      this.idle = !this.idle;
      if (this.idle) {
        if (this.reading) this.reading.since = 0;
      } else {
        this.setClocks();
      }
      this.track(this.idle ? 'app.idle' : 'app.active', this.openId, {
        untouched: Math.round(untouched),
        after: IDLE_AFTER,
      });
    }
    this.lap();
    const r = this.reading;
    if (r && r.row !== null && this.present) void api.call('event.end', r.row, this.readingData(r));
    const v = this.visit;
    if (v && v.id !== null && this.present) void api.call('event.end', v.id, visitData(v));
  }

  /** A view reports how far down it has been scrolled, from 0 to 1. */
  sawScroll(fraction: number): void {
    const r = this.reading;
    if (r && fraction > r.scroll[r.view]) r.scroll[r.view] = Math.min(1, fraction);
  }

  // ---- editions

  private get slots(): { due: Slot[]; coming: Slot[] } {
    return editionSlots(this.clock, this.settings.morningAt, this.settings.eveningAt);
  }
  /** The delivery shown. */
  get slot(): Slot {
    return this.slots.due[this.slotAgo];
  }
  /** The deliveries to come, soonest first. */
  get comingSlots(): Slot[] {
    return this.slots.coming;
  }
  /** Every delivery that has been due and can be stepped to, newest first. */
  get dueSlots(): Slot[] {
    return this.slots.due;
  }
  /** How many editions can be stepped to. */
  private get reach(): number {
    return this.slots.due.length;
  }
  get canOlder(): boolean {
    return this.slotAgo < this.reach - 1;
  }
  get canNewer(): boolean {
    return this.slotAgo > 0;
  }

  /** When the edition `ago` back was due, when the one after it is, and when the one before was. */
  private span(ago: number): [number, number, number] {
    const { due, coming } = this.slots;
    return [due[ago].at, (due[ago - 1] ?? coming[0]).at, due[ago + 1]?.at ?? due[ago].at - 12 * 3600];
  }
  /** Stories of the shown edition posted before this are ones an earlier edition did not carry. */
  get slotOpens(): number {
    return this.span(this.slotAgo)[2] - EDITION_LAG;
  }

  async showSlot(ago: number, resetCursor = true): Promise<void> {
    const want = Math.min(this.reach - 1, Math.max(0, ago));
    const request = ++this.slotRequest;
    const [due, next] = this.span(want);
    // (The third value, when the edition before was due, is only needed to make one.)
    const info = await api.call('edition.get', due, next);
    if (request !== this.slotRequest || this.mode !== 'edition') return;
    if (want !== this.slotAgo) this.editionError = '';
    this.slotAgo = want;
    this.applyEdition(info, resetCursor);
    if (resetCursor) {
      this.track('edition.show', null, {
        due,
        ago: want,
        made: info.edition !== null,
        stories: info.stories.length,
        unread: info.stories.filter((s) => s.opened === null && !s.skipped).length,
      });
    }
    // The edition most recently due is made without being asked, once; an earlier one on request.
    if (want === 0 && !info.edition && !info.making && this.keyPresent && this.autoMade !== due) {
      this.autoMade = due;
      this.makeEdition(false, true);
    }
  }

  /** Steps to the edition before (-1) or after (1) the one shown. */
  stepSlot(direction: 1 | -1): void {
    if (this.mode !== 'edition') return;
    const to = this.slotAgo - direction;
    if (to >= 0 && to < this.reach) void this.showSlot(to);
  }

  /**
   * Brings the clock up to date. When an edition has fallen due since, a reader who was on
   * the latest gets the new one; a reader on an earlier one stays there.
   */
  tick(): void {
    const before = this.slots.due[0].at;
    const shown = this.slot.at;
    this.clock = Date.now();
    this.armDue();
    const { due } = this.slots;
    if (due[0].at === before) return;
    const same = due.findIndex((s) => s.at === shown);
    this.slotAgo = Math.min(this.reach - 1, Math.max(0, same));
    if (this.mode === 'edition') void this.showSlot(shown === before ? 0 : this.slotAgo);
  }

  /** Wakes the app when the next edition falls due. */
  private armDue(): void {
    clearTimeout(this.dueTimer);
    const wait = this.slots.coming[0].at * 1000 - Date.now() + 1000;
    this.dueTimer = setTimeout(() => this.tick(), Math.min(wait, 2 ** 31 - 1));
  }

  /** The connection is back: pick up what could not be done without it. */
  cameOnline(): void {
    if (this.mode === 'edition' && this.slotAgo === 0 && !this.edition && !this.editionMaking && this.keyPresent) {
      this.makeEdition();
    } else if (this.mode === 'edition' && this.edition) {
      // Showing the edition again starts on the digests that could not be made ahead.
      void this.showSlot(this.slotAgo, false);
    }
    if (this.threadError) this.refreshThread();
  }

  private applyEdition(info: EditionInfo, resetCursor: boolean): void {
    const changed = info.edition?.id !== this.edition?.id;
    this.edition = info.edition;
    this.editionMaking = info.making;
    if (info.edition) this.editionError = '';
    this.stories = info.stories;
    if (resetCursor || changed || !this.stories.some((s) => s.id === this.cursor)) {
      // Start at the first story not yet read or skipped.
      this.cursor = (this.stories.find((s) => s.opened === null && !s.skipped) ?? this.stories[0])?.id ?? null;
    }
  }

  /** Makes the edition shown; `replace` makes it again. */
  makeEdition(replace = false, unasked = false): void {
    this.editionError = '';
    this.editionMaking = true;
    this.track('edition.ask', null, { due: this.slot.at, ago: this.slotAgo, replace, unasked });
    void api.call('edition.make', ...this.span(this.slotAgo), replace);
  }

  // ---- the front page as it is now, with each visit recorded

  async enterLive(): Promise<void> {
    if (this.mode === 'live') return;
    const unread = this.edition ? this.stories.filter((s) => s.opened === null && !s.skipped).length : 0;
    this.mode = 'live';
    this.liveShown = 30;
    this.liveError = '';
    this.liveLoading = true;
    this.stories = [];
    this.cursor = null;
    this.beginVisit(unread);
    const { stories, fetched } = await api.call('feed.get', 'top');
    if (this.mode !== 'live') return;
    this.stories = stories;
    this.cursor = stories[0]?.id ?? null;
    this.liveFetched = fetched;
    void this.placeLive();
    // Fresh enough that the data process started no refresh.
    if (fetched !== null && Date.now() / 1000 - fetched <= 60) this.liveLoading = false;
  }

  leaveLive(): void {
    if (this.mode !== 'live') return;
    this.endVisit();
    this.mode = 'edition';
    void this.showSlot(this.slotAgo);
  }

  refreshLive(): void {
    if (this.mode !== 'live') return;
    this.liveError = '';
    this.liveLoading = true;
    if (this.visit) this.visit.refreshes += 1;
    this.track('live.refresh', null, { sinceFetch: this.liveFetched === null ? null : Math.round(Date.now() / 1000 - this.liveFetched) });
    void api.call('feed.refresh', 'top');
  }

  private loadingMore = false;
  async moreLive(): Promise<void> {
    if (this.mode !== 'live' || this.loadingMore) return;
    this.loadingMore = true;
    try {
      const want = this.liveShown + 30;
      if (want > this.stories.length) {
        const more = await api.call('feed.more', 'top', this.stories.length);
        if (this.mode !== 'live') return;
        const have = new Set(this.stories.map((s) => s.id));
        this.stories = [...this.stories, ...more.filter((s) => !have.has(s.id))];
        void this.placeLive();
      }
      this.liveShown = Math.min(want, this.stories.length);
      this.track('live.more', null, { shown: this.liveShown });
    } finally {
      this.loadingMore = false;
    }
  }

  /** Finds which of the front page's stories an edition already holds. */
  private async placeLive(): Promise<void> {
    const found = await api.call('edition.of', this.stories.map((s) => s.id));
    if (this.mode === 'live') this.liveIn = found;
  }

  /** The list reports the lowest row that has come into view. */
  sawRank(rank: number): void {
    if (this.visit && rank > this.visit.deepest) this.visit.deepest = rank;
  }

  private beginVisit(unread: number): void {
    const visit: LiveVisit & { id: number | null } = { id: null, refreshes: 0, arrived: 0, deepest: 0, opened: [], unread };
    this.visit = visit;
    void api.call('event.start', 'live', null, visitData(visit)).then((id) => {
      visit.id = id;
      // Left before the row existed: close it now.
      if (this.visit !== visit) void api.call('event.end', id, visitData(visit));
    });
  }

  private endVisit(): void {
    const visit = this.visit;
    this.visit = null;
    if (visit && visit.id !== null) void api.call('event.end', visit.id, visitData(visit));
  }

  /** Away from the window is the end of a visit; coming back to the front page is another. */
  windowHidden(): void {
    if (this.away) return;
    this.away = true;
    this.endVisit();
    this.setClocks();
    this.track('app.blur', this.openId, { mode: this.mode, view: this.openId === null ? null : this.view });
  }
  windowShown(): void {
    if (this.away) this.track('app.focus', this.openId, { mode: this.mode });
    this.away = false;
    this.idle = false;
    this.tick();
    this.setClocks();
    if (this.mode === 'live' && !this.visit) this.beginVisit(0);
  }
  /** The window is closing: write what is still open. */
  windowClosing(): void {
    this.endVisit();
    this.endReading();
  }
  private away = false;
  private idle = false;

  /** Sets a story aside without opening it, or brings it back. */
  async toggleSkip(id: number | null = this.cursor): Promise<void> {
    const story = this.stories.find((s) => s.id === id);
    if (!story) return;
    const skipped = !story.skipped;
    this.track(skipped ? 'story.skip' : 'story.unskip', story.id, { from: this.mode, place: this.placeOf(story.id) });
    this.patchStory({ ...story, skipped });
    if (skipped && story.id === this.cursor) this.moveCursor(1);
    await api.call('story.skip', story.id, skipped);
  }

  /** Marks a story unread again. An open thread is closed, or it would count as read at once. */
  async markUnread(id: number | null = this.cursor): Promise<void> {
    const story = this.stories.find((s) => s.id === id);
    if (!story || story.opened === null) return;
    this.track('story.unread', story.id);
    if (this.openId === story.id) {
      this.endReading();
      api.closePage();
      this.openId = null;
      this.thread = null;
      this.digest = null;
      this.distilling = null;
      this.article = null;
      this.sources = null;
    }
    this.patchStory({ ...story, opened: null, seen: null });
    await api.call('story.unread', story.id);
  }

  /** Where a story sits in the list shown: its row, and in an edition its topic. */
  private placeOf(id: number): Record<string, unknown> {
    const row = this.stories.findIndex((s) => s.id === id) + 1;
    const topic = this.mode === 'edition' ? (this.edition?.topics.find((t) => t.stories.includes(id))?.label ?? null) : null;
    return { row: row || null, topic };
  }

  /** Draws the cursor where it is, if it was not drawn. True when that is all the key press did. */
  revealCursor(): boolean {
    if (this.cursorShown) return false;
    this.cursorShown = true;
    return this.cursor !== null && this.cursor !== this.openId;
  }

  moveCursor(by: number): void {
    const count = this.mode === 'live' ? Math.min(this.liveShown, this.stories.length) : this.stories.length;
    if (count === 0 || this.revealCursor()) return;
    const at = this.stories.findIndex((s) => s.id === this.cursor);
    const next = Math.min(count - 1, Math.max(0, at + by));
    this.cursor = this.stories[next].id;
  }

  private patchStory(story: Story): void {
    this.stories = this.stories.map((s) => (s.id === story.id ? story : s));
  }

  // ---- threads

  async open(id: number, comment: number | null = null): Promise<void> {
    if (this.openId !== id) {
      this.endReading();
      const listed = this.stories.find((s) => s.id === id);
      this.track('story.open', id, {
        from: comment !== null || !listed ? 'search' : this.mode,
        ...this.placeOf(id),
        again: listed ? listed.opened !== null : null,
        digest: listed?.digest ?? null,
        comments: listed?.comments ?? null,
      });
      if (this.visit) {
        const rank = this.stories.findIndex((s) => s.id === id) + 1;
        if (rank > 0) this.visit.opened.push({ id, rank });
      }
      api.closePage();
      this.openId = id;
      this.thread = null;
      this.threadError = '';
      this.digest = null;
      this.distilling = null;
      this.digestError = '';
      this.selectedStatement = null;
      this.sources = null;
      this.article = null;
      this.articleMode = 'reader';
      this.threadLoading = true;

      const [thread, digest, running, lastView] = await Promise.all([
        api.call('thread.open', id),
        api.call('digest.get', id),
        api.call('digest.running', id),
        api.call('thread.lastView', id),
      ]);
      if (this.openId !== id) return;
      if (thread) {
        this.thread = thread;
        this.patchStory(thread.story);
        // A cached thread older than two minutes is being refreshed behind it.
        this.threadLoading = Date.now() / 1000 - thread.fetched > 120;
      }
      this.digest = digest;
      if (running) this.distilling = { phase: 'sending', chars: 0, since: Date.now() };
      // A thread too small to distil unasked is quicker read than distilled: show its comments.
      // A thread not yet cached arrives later; until then the list's count is what is known.
      const count = thread?.story.comments ?? listed?.comments ?? Infinity;
      const small = !running && count < this.settings.autoDistilMin;
      this.view = lastView ?? (digest || (this.keyPresent && !small) ? 'digest' : 'original');
      this.startReading(id);
      void this.loadArticle(id);
      this.distilAhead(id);
    }
    if (comment !== null) this.showComment(comment);
  }

  /** Asks for the digest of the story the reader is likely to open after `id`. */
  private distilAhead(id: number): void {
    if (this.settings.distilAhead !== 'next' || !this.keyPresent || this.mode !== 'edition') return;
    const at = this.stories.findIndex((s) => s.id === id);
    if (at < 0) return;
    const next = this.stories.slice(at + 1).find((s) => s.opened === null && !s.skipped);
    if (next && next.digest === 'none') void api.call('digest.ahead', next.id);
  }

  refreshThread(): void {
    if (this.openId === null) return;
    this.threadError = '';
    this.threadLoading = true;
    void api.call('thread.refresh', this.openId);
  }

  setView(view: View): void {
    if (this.openId === null) return;
    if (view !== this.view) {
      this.lap();
      if (this.reading) this.reading.view = view;
      this.track('view', this.openId, { view, was: this.view });
    }
    this.view = view;
    if (view !== 'article') api.hidePage();
    if (view === 'original' || view === 'article') this.sources = null;
    void api.call('thread.view', this.openId, view);
  }

  showComment(comment: number): void {
    this.track('comment.jump', this.openId, { comment, from: this.view, statement: this.selectedStatement });
    this.setView('original');
    this.jump = { comment, n: (this.jump?.n ?? 0) + 1 };
  }

  async toggleStar(): Promise<void> {
    const story = this.openStory;
    if (!story) return;
    const starred = await api.call('star.toggle', story.id);
    this.track(starred ? 'story.star' : 'story.unstar', story.id);
    const patched = { ...story, starred };
    this.patchStory(patched);
    if (this.thread?.story.id === story.id) this.thread = { ...this.thread, story: patched };
  }

  // ---- digests

  distil(): void {
    if (this.openId === null) return;
    this.digestError = '';
    this.distilling = { phase: 'sending', chars: 0, since: Date.now() };
    this.track('digest.ask', this.openId, { again: this.digest !== null });
    void api.call('digest.run', this.openId);
  }

  selectStatement(statement: { id: string; text: string; comments: number[] }, heading: string): void {
    this.selectedStatement = statement.id;
    this.sources = { heading, statement: statement.text, ids: statement.comments };
    this.track('digest.sources', this.openId, { part: heading, statement: statement.id, comments: statement.comments.length });
  }

  showGroup(heading: string, ids: number[]): void {
    this.selectedStatement = null;
    this.sources = { heading, statement: '', ids };
    this.track('digest.sources', this.openId, { part: 'group', label: heading, comments: ids.length });
  }

  closeSources(): void {
    this.selectedStatement = null;
    this.sources = null;
  }

  async flag(statement: string, flagged: boolean): Promise<void> {
    if (!this.digest) return;
    await api.call('digest.flag', this.digest.root, statement, flagged);
    this.track('digest.flag', this.digest.root, { statement, flagged });
    const others = this.digest.flagged.filter((id) => id !== statement);
    this.digest = { ...this.digest, flagged: flagged ? [...others, statement] : others };
    if (flagged && this.selectedStatement === statement) this.closeSources();
  }

  // ---- articles

  /** Switches the article view between reader mode and the page itself. */
  setArticleMode(mode: 'reader' | 'original'): void {
    if (mode !== this.articleMode) this.track('article.mode', this.openId, { mode });
    this.articleMode = mode;
  }

  /** Fetches the open story's page once more, after reader mode failed on it. */
  retryArticle(): void {
    if (this.openId !== null) void this.loadArticle(this.openId, true);
  }

  private async loadArticle(id: number, again = false): Promise<void> {
    this.articleLoading = true;
    try {
      const article = await api.call('article.get', id, again);
      if (this.openId === id) this.article = article;
    } catch {
      // The article view reports a missing article itself.
    } finally {
      if (this.openId === id) this.articleLoading = false;
    }
  }

  // ---- settings

  /** Bigger (1) or smaller (-1) text, or the default (0): what the menu's size commands do. */
  stepTextSize(step: number): void {
    const size = step === 0 ? DEFAULT_SETTINGS.fontSize : this.settings.fontSize + step;
    const fontSize = Math.min(MAX_TEXT, Math.max(MIN_TEXT, size));
    if (fontSize !== this.settings.fontSize) void this.saveSettings({ fontSize });
  }

  async saveSettings(patch: Partial<Settings>): Promise<void> {
    this.settings = await api.call('settings.set', patch);
    this.track('settings', null, patch);
    // The whole window is drawn larger or smaller, so that every text keeps its proportion.
    if (patch.fontSize !== undefined) api.setZoom(this.settings.fontSize / BASE_TEXT);
    // Turned on while an edition is shown: start on it now.
    if (patch.distilAhead === 'edition' && this.mode === 'edition') void this.showSlot(this.slotAgo, false);
    if (patch.morningAt !== undefined || patch.eveningAt !== undefined) {
      // Other delivery times: the edition most recently due may be another one now.
      this.armDue();
      this.slotAgo = 0;
      if (this.mode === 'edition') void this.showSlot(0);
    }
  }

  // ---- events from the data process

  private handle(event: DataEvent): void {
    switch (event.type) {
      case 'feed': {
        if (this.mode !== 'live' || event.feed !== 'top') return;
        // Keep the rows loaded beyond the first page, and the cursor on its story.
        const before = new Set(this.stories.slice(0, 30).map((s) => s.id));
        const first = new Set(event.stories.map((s) => s.id));
        const tail = this.stories.slice(event.stories.length).filter((s) => !first.has(s.id));
        if (this.visit && before.size > 0) {
          this.visit.arrived += event.stories.slice(0, 30).filter((s) => !before.has(s.id)).length;
        }
        this.stories = [...event.stories, ...tail];
        if (this.cursor === null || !this.stories.some((s) => s.id === this.cursor)) {
          this.cursor = this.stories[0]?.id ?? null;
        }
        this.liveFetched = event.fetched;
        void this.placeLive();
        this.liveLoading = false;
        this.liveError = '';
        return;
      }
      case 'feed-error':
        if (this.mode !== 'live' || event.feed !== 'top') return;
        this.liveLoading = false;
        this.liveError = event.message;
        return;
      case 'thread':
        this.patchStory(event.thread.story);
        if (event.id !== this.openId) return;
        this.thread = event.thread;
        this.threadLoading = false;
        this.threadError = '';
        return;
      case 'thread-error':
        if (event.id !== this.openId) return;
        this.threadLoading = false;
        this.threadError = event.message;
        return;
      case 'digest-progress':
        if (event.id !== this.openId) return;
        this.digestError = '';
        this.distilling = {
          phase: event.phase,
          chars: event.chars,
          since: this.distilling?.since ?? Date.now(),
        };
        return;
      case 'digest': {
        const story = this.stories.find((s) => s.id === event.id);
        if (story) this.patchStory({ ...story, digest: 'fresh' });
        if (event.id !== this.openId) return;
        this.digest = event.digest;
        this.distilling = null;
        this.digestError = '';
        this.closeSources();
        return;
      }
      case 'digest-error':
        if (event.id !== this.openId) return;
        this.distilling = null;
        this.digestError = event.message;
        return;
      case 'edition':
        if (this.mode === 'edition') void this.showSlot(this.slotAgo, false);
        return;
      case 'edition-error':
        this.editionMaking = false;
        this.editionError = event.message;
        return;
      case 'article':
        // The page the reader just visited gave reader mode an article it did not have.
        if (event.id === this.openId) this.article = event.article;
        return;
      case 'ahead':
        this.ahead = event;
        return;
      case 'key':
        this.keyPresent = event.present;
        // A first key lets today's edition be made, and one already made be distilled.
        if (event.present && this.mode === 'edition') void this.showSlot(this.slotAgo, false);
        return;
    }
  }
}

export const app = new AppState();
export { api };
