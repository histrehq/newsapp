import { gunzipSync, gzipSync } from 'node:zlib';
import Database from 'better-sqlite3';
import {
  DEFAULT_SETTINGS,
  DIGEST_FORMAT,
  MADE_AHEAD,
  type Article,
  type Comment,
  type DayStats,
  type Digest,
  type DigestBody,
  type Edition,
  type EventKind,
  type EventRow,
  type LiveVisit,
  type PageInfo,
  type PageSource,
  type Topic,
  type FeedId,
  type SearchHit,
  type Settings,
  type Spend,
  type Stats,
  type Story,
  type View,
} from '@shared/types';
import { countOnce } from './validate';
import { escapeHtml, htmlToText } from './text';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS item (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  root INTEGER NOT NULL,
  parent INTEGER NOT NULL DEFAULT 0,
  author TEXT NOT NULL DEFAULT '',
  created INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL DEFAULT '',
  url TEXT,
  html TEXT,
  points INTEGER NOT NULL DEFAULT 0,
  comments INTEGER NOT NULL DEFAULT 0,
  ord INTEGER NOT NULL DEFAULT 0,
  depth INTEGER NOT NULL DEFAULT 0,
  fetched INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS item_root ON item (root, ord);
CREATE TABLE IF NOT EXISTS thread (root INTEGER PRIMARY KEY, fetched INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS feed (feed TEXT PRIMARY KEY, ids TEXT NOT NULL, fetched INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS visit (
  root INTEGER PRIMARY KEY, opened INTEGER NOT NULL, seen INTEGER NOT NULL, view TEXT
);
CREATE TABLE IF NOT EXISTS article (
  story INTEGER PRIMARY KEY, url TEXT, status TEXT NOT NULL, title TEXT NOT NULL,
  byline TEXT NOT NULL, site TEXT NOT NULL, html TEXT NOT NULL, text TEXT NOT NULL,
  reason TEXT NOT NULL, fetched INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS digest (
  root INTEGER PRIMARY KEY, body TEXT NOT NULL, snapshot INTEGER NOT NULL, people INTEGER NOT NULL,
  created INTEGER NOT NULL, model TEXT NOT NULL, prompt TEXT NOT NULL, tokens_in INTEGER NOT NULL,
  tokens_out INTEGER NOT NULL, tokens_cached INTEGER NOT NULL, cost REAL
);
CREATE TABLE IF NOT EXISTS flag (
  root INTEGER NOT NULL, statement TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL,
  PRIMARY KEY (root, statement)
);
CREATE TABLE IF NOT EXISTS spend (
  at INTEGER NOT NULL, root INTEGER NOT NULL, model TEXT NOT NULL, tokens_in INTEGER NOT NULL,
  tokens_out INTEGER NOT NULL, tokens_cached INTEGER NOT NULL, cost REAL, why TEXT
);
CREATE TABLE IF NOT EXISTS star (root INTEGER PRIMARY KEY, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS setting (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS skip (story INTEGER PRIMARY KEY, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS page (
  story INTEGER PRIMARY KEY, url TEXT NOT NULL, final_url TEXT NOT NULL, source TEXT NOT NULL,
  saved INTEGER NOT NULL, bytes INTEGER NOT NULL, html BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS edition (
  id INTEGER PRIMARY KEY AUTOINCREMENT, created INTEGER NOT NULL, topics TEXT NOT NULL,
  model TEXT NOT NULL, day INTEGER
);
CREATE TABLE IF NOT EXISTS event (
  id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, at INTEGER NOT NULL, ended INTEGER,
  data TEXT NOT NULL, story INTEGER
);
CREATE TABLE IF NOT EXISTS edition_story (story INTEGER PRIMARY KEY, edition INTEGER NOT NULL);
CREATE VIRTUAL TABLE IF NOT EXISTS fts_item USING fts5(
  title, body, author UNINDEXED, root UNINDEXED, tokenize = 'porter unicode61'
);
CREATE VIRTUAL TABLE IF NOT EXISTS fts_doc USING fts5(
  body, kind UNINDEXED, root UNINDEXED, tokenize = 'porter unicode61'
);
`;

const STORY_SELECT = `
SELECT i.id, i.kind, i.title, i.url, i.author, i.created, i.points, i.comments, i.html,
       v.opened, v.seen, d.snapshot AS digested, s.root IS NOT NULL AS starred,
       k.story IS NOT NULL AS skipped
FROM item i
LEFT JOIN visit v ON v.root = i.id
LEFT JOIN digest d ON d.root = i.id AND json_extract(d.body, '$.format') = ${DIGEST_FORMAT}
LEFT JOIN star s ON s.root = i.id
LEFT JOIN skip k ON k.story = i.id
`;

interface StoryRow {
  id: number;
  kind: string;
  title: string;
  url: string | null;
  author: string;
  created: number;
  points: number;
  comments: number;
  html: string | null;
  opened: number | null;
  seen: number | null;
  digested: number | null;
  starred: number;
  skipped: number;
}

export interface StoryInput {
  id: number;
  kind: string;
  title: string;
  url: string | null;
  author: string;
  created: number;
  points: number;
  comments: number;
  html: string | null;
}

export interface CommentInput {
  id: number;
  parent: number;
  author: string;
  created: number;
  html: string;
  depth: number;
}

const MARK_OPEN = '\u0001';
const MARK_CLOSE = '\u0002';
const markSnippet = (s: string): string =>
  escapeHtml(s).replaceAll(MARK_OPEN, '<mark>').replaceAll(MARK_CLOSE, '</mark>');

const now = (): number => Math.floor(Date.now() / 1000);

export class Store {
  private db: Database.Database;

  constructor(path: string) {
    this.db = new Database(path);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('synchronous = NORMAL');
    this.db.pragma('foreign_keys = ON');
    this.db.exec(SCHEMA);
    // Digests stored in an earlier shape are not shown, so search must not find them either.
    this.db
      .prepare(
        `DELETE FROM fts_doc WHERE rowid IN
           (SELECT root * 2 + 1 FROM digest WHERE json_extract(body, '$.format') IS NOT ?)`,
      )
      .run(DIGEST_FORMAT);
    // Editions made before they belonged to a day are for the day they were made on.
    const columns = this.db.prepare("SELECT name FROM pragma_table_info('edition')").all() as { name: string }[];
    if (!columns.some((c) => c.name === 'day')) this.db.exec('ALTER TABLE edition ADD COLUMN day INTEGER');
    this.db.exec('UPDATE edition SET day = created WHERE day IS NULL');
    const eventColumns = this.db.prepare("SELECT name FROM pragma_table_info('event')").all() as { name: string }[];
    if (!eventColumns.some((c) => c.name === 'story')) this.db.exec('ALTER TABLE event ADD COLUMN story INTEGER');
    this.db.exec('CREATE INDEX IF NOT EXISTS event_kind_at ON event (kind, at)');
    const spendColumns = this.db.prepare("SELECT name FROM pragma_table_info('spend')").all() as { name: string }[];
    if (!spendColumns.some((c) => c.name === 'why')) {
      this.db.exec('ALTER TABLE spend ADD COLUMN why TEXT');
      // What set off each earlier request is in the record of digests made. A request with
      // no digest to show for it was a reply that could not be used.
      this.db.exec(
        `UPDATE spend SET why = CASE WHEN root = 0 THEN 'sort' ELSE coalesce(
           (SELECT json_extract(e.data, '$.why') FROM event e
            WHERE e.kind = 'digest.made' AND e.story = spend.root AND e.at BETWEEN spend.at - 5 AND spend.at + 5
            LIMIT 1), 'opened') END`,
      );
    }
  }

  close(): void {
    this.db.close();
  }

  // ---- stories and feeds

  private toStory(r: StoryRow): Story {
    return {
      id: r.id,
      kind: r.kind,
      title: r.title,
      url: r.url,
      author: r.author,
      created: r.created,
      points: r.points,
      comments: r.comments,
      html: r.html,
      opened: r.opened,
      seen: r.seen,
      digest: r.digested === null ? 'none' : r.comments > r.digested ? 'stale' : 'fresh',
      starred: r.starred === 1,
      skipped: r.skipped === 1,
    };
  }

  story(id: number): Story | null {
    const row = this.db.prepare(`${STORY_SELECT} WHERE i.id = ? AND i.kind != 'comment'`).get(id) as
      | StoryRow
      | undefined;
    return row ? this.toStory(row) : null;
  }

  /** The stories of `ids` that are in the cache, in the order of `ids`. */
  stories(ids: number[]): Story[] {
    const rows = this.db
      .prepare(`${STORY_SELECT} WHERE i.id IN (SELECT value FROM json_each(?)) AND i.kind != 'comment'`)
      .all(JSON.stringify(ids)) as StoryRow[];
    const byId = new Map(rows.map((r) => [r.id, r]));
    return ids.flatMap((id) => {
      const row = byId.get(id);
      return row ? [this.toStory(row)] : [];
    });
  }

  saveStories(stories: StoryInput[]): void {
    const existing = this.db.prepare('SELECT title, html FROM item WHERE id = ?');
    const upsert = this.db.prepare(`
      INSERT INTO item (id, kind, root, author, created, title, url, html, points, comments, fetched)
      VALUES (@id, @kind, @id, @author, @created, @title, @url, @html, @points, @comments, @fetched)
      ON CONFLICT (id) DO UPDATE SET kind = excluded.kind, author = excluded.author,
        created = excluded.created, title = excluded.title, url = excluded.url,
        html = excluded.html, points = excluded.points, comments = excluded.comments,
        fetched = excluded.fetched`);
    const dropFts = this.db.prepare('DELETE FROM fts_item WHERE rowid = ?');
    const addFts = this.db.prepare(
      'INSERT INTO fts_item (rowid, title, body, author, root) VALUES (?, ?, ?, ?, ?)',
    );
    const fetched = now();
    this.db.transaction(() => {
      for (const s of stories) {
        const before = existing.get(s.id) as { title: string; html: string | null } | undefined;
        upsert.run({ ...s, fetched });
        if (!before || before.title !== s.title || before.html !== s.html) {
          if (before) dropFts.run(s.id);
          addFts.run(s.id, s.title, s.html ? htmlToText(s.html) : '', s.author, s.id);
        }
      }
    })();
  }

  feed(feed: FeedId): { ids: number[]; fetched: number } | null {
    const row = this.db.prepare('SELECT ids, fetched FROM feed WHERE feed = ?').get(feed) as
      | { ids: string; fetched: number }
      | undefined;
    return row ? { ids: JSON.parse(row.ids) as number[], fetched: row.fetched } : null;
  }

  saveFeed(feed: FeedId, ids: number[]): number {
    const fetched = now();
    this.db
      .prepare(
        `INSERT INTO feed (feed, ids, fetched) VALUES (?, ?, ?)
         ON CONFLICT (feed) DO UPDATE SET ids = excluded.ids, fetched = excluded.fetched`,
      )
      .run(feed, JSON.stringify(ids), fetched);
    return fetched;
  }

  // ---- threads

  threadFetched(root: number): number | null {
    const row = this.db.prepare('SELECT fetched FROM thread WHERE root = ?').get(root) as
      | { fetched: number }
      | undefined;
    return row?.fetched ?? null;
  }

  comments(root: number): Comment[] {
    return this.db
      .prepare(
        `SELECT id, parent, author, created, html, depth FROM item
         WHERE root = ? AND kind = 'comment' ORDER BY ord`,
      )
      .all(root) as Comment[];
  }

  /** Replaces the comments of a thread with `comments`, which must be in display order. */
  saveThread(root: number, comments: CommentInput[]): void {
    const before = new Map(
      (
        this.db.prepare(`SELECT id, html FROM item WHERE root = ? AND kind = 'comment'`).all(root) as {
          id: number;
          html: string;
        }[]
      ).map((r) => [r.id, r.html]),
    );
    const upsert = this.db.prepare(`
      INSERT INTO item (id, kind, root, parent, author, created, html, ord, depth, fetched)
      VALUES (@id, 'comment', @root, @parent, @author, @created, @html, @ord, @depth, @fetched)
      ON CONFLICT (id) DO UPDATE SET root = excluded.root, parent = excluded.parent,
        author = excluded.author, created = excluded.created, html = excluded.html,
        ord = excluded.ord, depth = excluded.depth, fetched = excluded.fetched`);
    const dropItem = this.db.prepare('DELETE FROM item WHERE id = ?');
    const dropFts = this.db.prepare('DELETE FROM fts_item WHERE rowid = ?');
    const addFts = this.db.prepare(
      'INSERT INTO fts_item (rowid, title, body, author, root) VALUES (?, ?, ?, ?, ?)',
    );
    const fetched = now();
    this.db.transaction(() => {
      comments.forEach((c, ord) => {
        upsert.run({ ...c, root, ord, fetched });
        const old = before.get(c.id);
        if (old !== c.html) {
          if (old !== undefined) dropFts.run(c.id);
          addFts.run(c.id, '', htmlToText(c.html), c.author, root);
        }
        before.delete(c.id);
      });
      // Whatever is left was in the cache and is no longer in the thread.
      for (const id of before.keys()) {
        dropItem.run(id);
        dropFts.run(id);
      }
      this.db
        .prepare(
          `INSERT INTO thread (root, fetched) VALUES (?, ?)
           ON CONFLICT (root) DO UPDATE SET fetched = excluded.fetched`,
        )
        .run(root, fetched);
    })();
  }

  /** Records that the thread was opened, and returns when it was opened before that. */
  visit(root: number, seen: number): number | null {
    const before = this.db.prepare('SELECT opened FROM visit WHERE root = ?').get(root) as
      | { opened: number }
      | undefined;
    this.db
      .prepare(
        `INSERT INTO visit (root, opened, seen) VALUES (?, ?, ?)
         ON CONFLICT (root) DO UPDATE SET opened = excluded.opened, seen = excluded.seen`,
      )
      .run(root, now(), seen);
    return before?.opened ?? null;
  }

  /** Forgets that the thread was opened. */
  forgetVisit(root: number): void {
    this.db.prepare('DELETE FROM visit WHERE root = ?').run(root);
  }

  setSeen(root: number, seen: number): void {
    this.db.prepare('UPDATE visit SET seen = ? WHERE root = ?').run(seen, root);
  }

  setView(root: number, view: View): void {
    this.db.prepare('UPDATE visit SET view = ? WHERE root = ?').run(view, root);
  }

  lastView(root: number): View | null {
    const row = this.db.prepare('SELECT view FROM visit WHERE root = ?').get(root) as
      | { view: string | null }
      | undefined;
    const view = row?.view ?? null;
    // An earlier build had a map view; a thread last read there opens in the digest.
    return view === 'digest' || view === 'original' || view === 'article' ? view : view ? 'digest' : null;
  }

  toggleStar(root: number): boolean {
    const removed = this.db.prepare('DELETE FROM star WHERE root = ?').run(root).changes > 0;
    if (!removed) this.db.prepare('INSERT INTO star (root, at) VALUES (?, ?)').run(root, now());
    return !removed;
  }

  setSkip(story: number, skipped: boolean): void {
    if (skipped) this.db.prepare('INSERT OR REPLACE INTO skip (story, at) VALUES (?, ?)').run(story, now());
    else this.db.prepare('DELETE FROM skip WHERE story = ?').run(story);
  }

  // ---- editions

  /** The edition due at or after `from` and before `to`. */
  editionFor(from: number, to: number): Edition | null {
    const row = this.db
      .prepare('SELECT id, created, day, topics FROM edition WHERE day >= ? AND day < ? ORDER BY id DESC LIMIT 1')
      .get(from, to) as { id: number; created: number; day: number; topics: string } | undefined;
    return row ? { id: row.id, created: row.created, day: row.day, topics: JSON.parse(row.topics) as Topic[] } : null;
  }

  /** Which of `ids` have already been in an edition. */
  inEditions(ids: number[]): Set<number> {
    const rows = this.db
      .prepare('SELECT story FROM edition_story WHERE story IN (SELECT value FROM json_each(?))')
      .all(JSON.stringify(ids)) as { story: number }[];
    return new Set(rows.map((r) => r.story));
  }

  /** For each of `ids` that an edition holds, when that edition was due. */
  editionOf(ids: number[]): Record<number, number> {
    const rows = this.db
      .prepare(
        `SELECT s.story, e.day FROM edition_story s JOIN edition e ON e.id = s.edition
         WHERE s.story IN (SELECT value FROM json_each(?))`,
      )
      .all(JSON.stringify(ids)) as { story: number; day: number }[];
    return Object.fromEntries(rows.map((r) => [r.story, r.day]));
  }

  /** `day` is when the edition was due. */
  saveEdition(topics: Topic[], model: string, day: number): number {
    return this.db.transaction(() => {
      const id = Number(
        this.db
          .prepare('INSERT INTO edition (created, topics, model, day) VALUES (?, ?, ?, ?)')
          .run(now(), JSON.stringify(topics), model, day).lastInsertRowid,
      );
      // A story that an earlier edition also holds stays counted with that one.
      const add = this.db.prepare('INSERT OR IGNORE INTO edition_story (story, edition) VALUES (?, ?)');
      for (const topic of topics) for (const story of topic.stories) add.run(story, id);
      return id;
    })();
  }

  dropEdition(id: number): void {
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM edition_story WHERE edition = ?').run(id);
      this.db.prepare('DELETE FROM edition WHERE id = ?').run(id);
    })();
  }

  // ---- usage, kept on this machine only

  startEvent(kind: EventKind, story: number | null, data: unknown): number {
    return Number(
      this.db
        .prepare('INSERT INTO event (kind, at, story, data) VALUES (?, ?, ?, ?)')
        .run(kind, now(), story, JSON.stringify(data)).lastInsertRowid,
    );
  }

  logEvent(kind: EventKind, story: number | null, data: unknown): void {
    this.db
      .prepare('INSERT INTO event (kind, at, story, data) VALUES (?, ?, ?, ?)')
      .run(kind, now(), story, JSON.stringify(data ?? {}));
  }

  recentEvents(limit: number, prefix = ''): EventRow[] {
    const rows = this.db
      .prepare("SELECT id, kind, at, ended, story, data FROM event WHERE kind LIKE ? || '%' ORDER BY id DESC LIMIT ?")
      .all(prefix, Math.max(1, Math.min(5000, limit))) as (Omit<EventRow, 'data'> & { data: string })[];
    return rows.map((r) => ({ ...r, data: JSON.parse(r.data) as Record<string, unknown> }));
  }

  endEvent(id: number, data: unknown): void {
    this.db.prepare('UPDATE event SET ended = ?, data = ? WHERE id = ?').run(now(), JSON.stringify(data), id);
  }

  // ---- articles

  article(story: number): (Article & { text: string }) | null {
    return (
      (this.db
        .prepare(
          'SELECT story, url, status, title, byline, site, html, text, reason, fetched FROM article WHERE story = ?',
        )
        .get(story) as (Article & { text: string }) | undefined) ?? null
    );
  }

  saveArticle(a: Article, text: string): void {
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT OR REPLACE INTO article (story, url, status, title, byline, site, html, text, reason, fetched)
           VALUES (@story, @url, @status, @title, @byline, @site, @html, @text, @reason, @fetched)`,
        )
        .run({ ...a, text });
      this.db.prepare('DELETE FROM fts_doc WHERE rowid = ?').run(a.story * 2);
      if (a.status === 'ok') {
        this.db
          .prepare(`INSERT INTO fts_doc (rowid, body, kind, root) VALUES (?, ?, 'article', ?)`)
          .run(a.story * 2, text, a.story);
      }
    })();
  }

  // ---- whole pages, kept so that they can be processed again without the network

  /**
   * Saves a story's page as it was received. A page from a better source is not replaced
   * by one from a worse: the reader's own visit beats a hidden browser, which beats a
   * plain request. Returns whether it was saved.
   */
  savePage(story: number, url: string, finalUrl: string, source: PageSource, html: string): boolean {
    const rank: Record<string, number> = { fetched: 1, rendered: 2, visited: 3 };
    const held = this.pageInfo(story);
    if (held && held.url === url && (rank[held.source] ?? 0) > rank[source]) return false;
    this.db
      .prepare(
        `INSERT OR REPLACE INTO page (story, url, final_url, source, saved, bytes, html)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(story, url, finalUrl, source, now(), Buffer.byteLength(html), gzipSync(html));
    return true;
  }

  pageInfo(story: number): PageInfo | null {
    return (
      (this.db
        .prepare('SELECT story, url, final_url AS finalUrl, source, saved, bytes FROM page WHERE story = ?')
        .get(story) as PageInfo | undefined) ?? null
    );
  }

  pageHtml(story: number): string | null {
    const row = this.db.prepare('SELECT html FROM page WHERE story = ?').get(story) as { html: Buffer } | undefined;
    return row ? gunzipSync(row.html).toString('utf8') : null;
  }

  // ---- digests

  digest(root: number): Digest | null {
    const row = this.db.prepare('SELECT * FROM digest WHERE root = ?').get(root) as
      | {
          body: string;
          snapshot: number;
          people: number;
          created: number;
          model: string;
          prompt: string;
          tokens_in: number;
          tokens_out: number;
          tokens_cached: number;
          cost: number | null;
        }
      | undefined;
    if (!row) return null;
    const body = JSON.parse(row.body) as DigestBody;
    // A digest stored in an earlier shape cannot be shown; the thread counts as not distilled.
    if (body.format !== DIGEST_FORMAT) return null;
    const flagged = (
      this.db.prepare('SELECT statement FROM flag WHERE root = ?').all(root) as { statement: string }[]
    ).map((f) => f.statement);
    return {
      ...countOnce(body),
      root,
      snapshotComments: row.snapshot,
      people: row.people,
      created: row.created,
      model: row.model,
      promptVersion: row.prompt,
      tokensIn: row.tokens_in,
      tokensOut: row.tokens_out,
      tokensCached: row.tokens_cached,
      cost: row.cost,
      flagged,
    };
  }

  saveDigest(d: Omit<Digest, 'flagged'>): void {
    const { root, snapshotComments, people, created, model, promptVersion, tokensIn, tokensOut, tokensCached, cost, ...body } = d;
    const searchable = [
      body.gist,
      ...body.findings.flatMap((f) => [f.text, f.dispute]),
      ...body.deeper.map((d) => d.text),
      ...body.usual.flatMap((g) => [g.label, g.line]),
      ...body.rest.map((g) => g.label),
    ]
      .filter(Boolean)
      .join('\n');
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT OR REPLACE INTO digest
             (root, body, snapshot, people, created, model, prompt, tokens_in, tokens_out, tokens_cached, cost)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(root, JSON.stringify(body), snapshotComments, people, created, model, promptVersion, tokensIn, tokensOut, tokensCached, cost);
      // Flags belong to the statements of the digest they were made on.
      this.db.prepare('DELETE FROM flag WHERE root = ?').run(root);
      this.db.prepare('DELETE FROM fts_doc WHERE rowid = ?').run(root * 2 + 1);
      this.db
        .prepare(`INSERT INTO fts_doc (rowid, body, kind, root) VALUES (?, ?, 'digest', ?)`)
        .run(root * 2 + 1, searchable, root);
    })();
  }

  /** `why` is what set the request off: a reason for distilling, or 'sort' for an edition's sections. */
  recordSpend(root: number, model: string, tokensIn: number, tokensOut: number, tokensCached: number, cost: number | null, why: string): void {
    this.db
      .prepare(
        'INSERT INTO spend (at, root, model, tokens_in, tokens_out, tokens_cached, cost, why) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(now(), root, model, tokensIn, tokensOut, tokensCached, cost, why);
  }

  spend(): Spend {
    return this.db
      .prepare(
        `SELECT count(*) AS runs, coalesce(sum(tokens_in), 0) AS tokensIn,
                coalesce(sum(tokens_out), 0) AS tokensOut, coalesce(sum(cost), 0) AS cost,
                coalesce(sum(cost) FILTER (WHERE at > ?), 0) AS costDay
         FROM spend`,
      )
      .get(now() - 86_400) as Spend;
  }

  // ---- the record added up, for the dashboard

  /** `bounds` are where each day begins and where the last one ends, oldest first. */
  stats(bounds: number[]): Stats {
    const from = bounds[0];
    const to = bounds[bounds.length - 1];
    const days: DayStats[] = bounds.slice(0, -1).map(() => ({
      reading: { digest: 0, original: 0, article: 0 },
      threads: 0,
      visits: 0,
      visitsEmpty: 0,
      visitSeconds: 0,
      refreshes: 0,
      costAhead: 0,
      costOpened: 0,
      costSorting: 0,
    }));
    const dayOf = (at: number): number => {
      let i = days.length - 1;
      while (i > 0 && at < bounds[i]) i -= 1;
      return i;
    };

    const spent = this.db
      .prepare('SELECT at, root, why, cost FROM spend WHERE at >= ? AND at < ? AND cost IS NOT NULL')
      .all(from, to) as { at: number; root: number; why: string | null; cost: number }[];
    for (const r of spent) {
      const day = days[dayOf(r.at)];
      // A row with no reason was written by an earlier build.
      const why = r.why ?? (r.root === 0 ? 'sort' : 'opened');
      if (why === 'sort') day.costSorting += r.cost;
      else if (MADE_AHEAD.includes(why)) day.costAhead += r.cost;
      else day.costOpened += r.cost;
    }

    const events = this.db
      .prepare(
        `SELECT kind, at, ended, story, data FROM event
         WHERE kind IN ('story.read', 'live', 'digest.made') AND at >= ? AND at < ?`,
      )
      .all(from, to) as { kind: string; at: number; ended: number | null; story: number | null; data: string }[];
    const threads = days.map(() => new Set<number>());
    const ahead = new Set<number>();
    for (const e of events) {
      const at = dayOf(e.at);
      const day = days[at];
      const data = JSON.parse(e.data) as Record<string, unknown>;
      if (e.kind === 'story.read') {
        const seconds = (data.seconds ?? {}) as Partial<Record<View, number>>;
        const total = (seconds.digest ?? 0) + (seconds.original ?? 0) + (seconds.article ?? 0);
        day.reading.digest += seconds.digest ?? 0;
        day.reading.original += seconds.original ?? 0;
        day.reading.article += seconds.article ?? 0;
        if (total >= 1 && e.story !== null) threads[at].add(e.story);
      } else if (e.kind === 'live') {
        const visit = data as unknown as LiveVisit;
        day.visits += 1;
        day.visitSeconds += (e.ended ?? e.at) - e.at;
        day.refreshes += visit.refreshes ?? 0;
        if ((visit.opened ?? []).length === 0) day.visitsEmpty += 1;
      } else if (e.story !== null && MADE_AHEAD.includes(String(data.why))) {
        ahead.add(e.story);
      }
    }
    days.forEach((day, i) => (day.threads = threads[i].size));

    const editions = this.db
      .prepare('SELECT id, day, topics FROM edition WHERE day >= ? AND day < ? ORDER BY day')
      .all(from, to) as { id: number; day: number; topics: string }[];
    const held = editions.map((e) => ({ id: e.id, day: e.day, topics: JSON.parse(e.topics) as Topic[] }));
    const state = new Map(
      (
        this.db
          .prepare(
            `SELECT j.value AS id, v.root IS NOT NULL AS read, k.story IS NOT NULL AS skipped
             FROM json_each(?) j LEFT JOIN visit v ON v.root = j.value LEFT JOIN skip k ON k.story = j.value`,
          )
          .all(JSON.stringify([...new Set([...held.flatMap((e) => e.topics.flatMap((t) => t.stories)), ...ahead])])) as {
          id: number;
          read: number;
          skipped: number;
        }[]
      ).map((r) => [r.id, r]),
    );
    const tally = (ids: number[]): { stories: number; read: number; skipped: number } => ({
      stories: ids.length,
      read: ids.filter((id) => state.get(id)?.read === 1).length,
      skipped: ids.filter((id) => state.get(id)?.read !== 1 && state.get(id)?.skipped === 1).length,
    });
    const sections = new Map<string, number[]>();
    for (const edition of held) {
      for (const topic of edition.topics) sections.set(topic.label, [...(sections.get(topic.label) ?? []), ...topic.stories]);
    }
    return {
      days,
      editions: held.map((e) => ({ id: e.id, day: e.day, ...tally(e.topics.flatMap((t) => t.stories)) })),
      sections: [...sections]
        .map(([label, ids]) => ({ label, ...tally(ids) }))
        .sort((a, b) => b.stories - a.stories),
      aheadMade: ahead.size,
      aheadOpened: [...ahead].filter((id) => state.get(id)?.read === 1).length,
    };
  }

  setFlag(root: number, statement: string, text: string, flagged: boolean): void {
    if (flagged) {
      this.db
        .prepare('INSERT OR REPLACE INTO flag (root, statement, text, at) VALUES (?, ?, ?, ?)')
        .run(root, statement, text, now());
    } else {
      this.db.prepare('DELETE FROM flag WHERE root = ? AND statement = ?').run(root, statement);
    }
  }

  // ---- settings

  settings(): Settings {
    const rows = this.db.prepare('SELECT key, value FROM setting').all() as {
      key: string;
      value: string;
    }[];
    const stored: Record<string, unknown> = {};
    for (const r of rows) stored[r.key] = JSON.parse(r.value);
    // An earlier build kept this as on or off, and on meant the next story only.
    if (typeof stored.distilAhead === 'boolean') stored.distilAhead = stored.distilAhead ? DEFAULT_SETTINGS.distilAhead : 'off';
    return { ...DEFAULT_SETTINGS, ...(stored as Partial<Settings>) };
  }

  saveSettings(patch: Partial<Settings>): Settings {
    const put = this.db.prepare('INSERT OR REPLACE INTO setting (key, value) VALUES (?, ?)');
    for (const [key, value] of Object.entries(patch)) {
      if (key in DEFAULT_SETTINGS && value !== undefined) put.run(key, JSON.stringify(value));
    }
    return this.settings();
  }

  // ---- search

  search(input: string): SearchHit[] {
    let author: string | null = null;
    const rest = input.replace(/\b(?:author|by):(\S+)/i, (_whole, name: string) => {
      author = name;
      return ' ';
    });
    const words = rest.match(/[\p{L}\p{N}_]+/gu) ?? [];
    if (words.length === 0 && !author) return [];

    const hits: SearchHit[] = [];
    if (words.length === 0) {
      // Author only: that person's most recent cached comments and stories.
      const rows = this.db
        .prepare(
          `SELECT i.id, i.root, i.kind, i.author, i.created, i.title, substr(f.body, 1, 220) AS body,
                  s.title AS story_title
           FROM item i JOIN item s ON s.id = i.root JOIN fts_item f ON f.rowid = i.id
           WHERE i.author = ? ORDER BY i.created DESC LIMIT 60`,
        )
        .all(author) as { id: number; root: number; kind: string; author: string; created: number; title: string; body: string; story_title: string }[];
      for (const r of rows) {
        hits.push({
          kind: r.kind === 'comment' ? 'comment' : 'story',
          root: r.root,
          comment: r.kind === 'comment' ? r.id : null,
          title: r.story_title,
          author: r.author,
          created: r.created,
          snippet: escapeHtml(r.body),
          remote: false,
        });
      }
      return hits;
    }

    // Each word must match; the last one matches as a prefix, for results while typing.
    const match = words.map((w, i) => `"${w}"${i === words.length - 1 ? '*' : ''}`).join(' ');
    const itemRows = this.db
      .prepare(
        `SELECT f.rowid AS id, f.root AS root, f.author AS author, i.kind AS kind, i.created AS created,
                s.title AS story_title,
                snippet(fts_item, 1, '${MARK_OPEN}', '${MARK_CLOSE}', '…', 28) AS body_snip
         FROM fts_item f JOIN item i ON i.id = f.rowid JOIN item s ON s.id = f.root
         WHERE fts_item MATCH ? ${author ? 'AND f.author = ?' : ''}
         ORDER BY bm25(fts_item, 6.0, 1.0) LIMIT 80`,
      )
      .all(...(author ? [match, author] : [match])) as {
      id: number;
      root: number;
      author: string;
      kind: string;
      created: number;
      story_title: string;
      body_snip: string;
    }[];
    for (const r of itemRows) {
      const isComment = r.kind === 'comment';
      hits.push({
        kind: isComment ? 'comment' : 'story',
        root: r.root,
        comment: isComment ? r.id : null,
        title: r.story_title,
        author: r.author,
        created: r.created,
        snippet: r.body_snip.includes(MARK_OPEN) ? markSnippet(r.body_snip) : '',
        remote: false,
      });
    }
    if (!author) {
      const docRows = this.db
        .prepare(
          `SELECT f.root AS root, f.kind AS kind, s.title AS story_title, s.author AS author,
                  s.created AS created,
                  snippet(fts_doc, 0, '${MARK_OPEN}', '${MARK_CLOSE}', '…', 28) AS snip
           FROM fts_doc f JOIN item s ON s.id = f.root
           WHERE fts_doc MATCH ? ORDER BY rank LIMIT 20`,
        )
        .all(match) as { root: number; kind: 'article' | 'digest'; story_title: string; author: string; created: number; snip: string }[];
      for (const r of docRows) {
        hits.push({
          kind: r.kind,
          root: r.root,
          comment: null,
          title: r.story_title,
          author: r.author,
          created: r.created,
          snippet: markSnippet(r.snip),
          remote: false,
        });
      }
    }
    return hits;
  }
}
