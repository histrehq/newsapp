import type { FeedId, SearchHit } from '@shared/types';
import type { CommentInput, StoryInput } from './db';
import { cleanComment } from './sanitize';
import { escapeHtml, htmlToText } from './text';

const FIREBASE = 'https://hacker-news.firebaseio.com/v0';
const ALGOLIA = 'https://hn.algolia.com/api/v1';

const FEED_PATH: Record<FeedId, string> = {
  top: 'topstories',
  new: 'newstories',
  best: 'beststories',
  ask: 'askstories',
  show: 'showstories',
};

interface FirebaseItem {
  id: number;
  type?: string;
  by?: string;
  time?: number;
  title?: string;
  url?: string;
  text?: string;
  score?: number;
  descendants?: number;
  kids?: number[];
  parent?: number;
  deleted?: boolean;
  dead?: boolean;
}

interface AlgoliaItem {
  id: number;
  author: string | null;
  created_at_i: number;
  text: string | null;
  title: string | null;
  url: string | null;
  points: number | null;
  parent_id: number | null;
  type: string;
  children: AlgoliaItem[];
}

async function getJson<T>(url: string, timeoutMs: number): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`${new URL(url).hostname} answered ${res.status}`);
  return (await res.json()) as T;
}

/** Runs `work` over `items`, at most `limit` at a time, keeping the order of results. */
export async function pooled<T, R>(
  items: T[],
  limit: number,
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const runner = async (): Promise<void> => {
    while (next < items.length) {
      const i = next;
      next += 1;
      results[i] = await work(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runner));
  return results;
}

const firebaseItem = (id: number): Promise<FirebaseItem | null> =>
  getJson<FirebaseItem | null>(`${FIREBASE}/item/${id}.json`, 10_000).catch(() => null);

function toStory(item: FirebaseItem): StoryInput | null {
  if (item.deleted || item.dead || !item.title || item.type === 'comment') return null;
  return {
    id: item.id,
    kind: item.type ?? 'story',
    title: item.title,
    url: item.url ?? null,
    author: item.by ?? '',
    created: item.time ?? 0,
    points: item.score ?? 0,
    comments: item.descendants ?? 0,
    html: item.text ? cleanComment(item.text) : null,
  };
}

export function fetchFeedIds(feed: FeedId): Promise<number[]> {
  return getJson<number[]>(`${FIREBASE}/${FEED_PATH[feed]}.json`, 10_000);
}

export async function fetchStories(ids: number[]): Promise<StoryInput[]> {
  const items = await pooled(ids, 24, firebaseItem);
  return items.flatMap((item) => {
    const story = item ? toStory(item) : null;
    return story ? [story] : [];
  });
}

/** Walks a comment subtree through Firebase: one request per comment. */
async function firebaseSubtree(
  ids: number[],
  depth: number,
  budget: { left: number },
): Promise<CommentInput[]> {
  const allowed = ids.slice(0, Math.max(0, budget.left));
  budget.left -= allowed.length;
  const items = await pooled(allowed, 24, firebaseItem);
  const out: CommentInput[] = [];
  for (const item of items) {
    if (!item || item.deleted || item.dead || !item.text) continue;
    out.push({
      id: item.id,
      parent: item.parent ?? 0,
      author: item.by ?? '',
      created: item.time ?? 0,
      html: cleanComment(item.text),
      depth,
    });
    if (item.kids?.length) out.push(...(await firebaseSubtree(item.kids, depth + 1, budget)));
  }
  return out;
}

function flattenAlgolia(node: AlgoliaItem, depth: number, out: CommentInput[]): void {
  // A comment with no text is deleted; its replies are still shown, one level up.
  const kept = node.text !== null && node.author !== null;
  if (kept) {
    out.push({
      id: node.id,
      parent: node.parent_id ?? 0,
      author: node.author ?? '',
      created: node.created_at_i,
      html: cleanComment(node.text ?? ''),
      depth,
    });
  }
  for (const child of node.children ?? []) flattenAlgolia(child, kept ? depth + 1 : depth, out);
}

export interface FetchedThread {
  story: StoryInput;
  comments: CommentInput[];
}

/**
 * One request to Algolia for the whole tree, one to Firebase for the live story. Firebase
 * supplies the site's order of top-level comments and the ones Algolia has not indexed yet.
 * When Algolia fails, the whole tree is walked through Firebase instead.
 */
export async function fetchThread(id: number): Promise<FetchedThread> {
  const [tree, live] = await Promise.all([
    getJson<AlgoliaItem>(`${ALGOLIA}/items/${id}`, 30_000).catch(() => null),
    firebaseItem(id),
  ]);
  const story = live ? toStory(live) : null;
  if (!story && !tree) throw new Error('Hacker News could not be reached.');
  if (!story) {
    // Firebase is down or the item is gone there; use what Algolia has.
    const t = tree as AlgoliaItem;
    const comments: CommentInput[] = [];
    for (const child of t.children ?? []) flattenAlgolia(child, 0, comments);
    return {
      story: {
        id,
        kind: t.type,
        title: t.title ?? '',
        url: t.url,
        author: t.author ?? '',
        created: t.created_at_i,
        points: t.points ?? 0,
        comments: comments.length,
        html: t.text ? cleanComment(t.text) : null,
      },
      comments,
    };
  }

  const kids = live?.kids ?? [];
  if (!tree) {
    return { story, comments: await firebaseSubtree(kids, 0, { left: 3000 }) };
  }

  const branches = new Map<number, CommentInput[]>();
  for (const child of tree.children ?? []) {
    const branch: CommentInput[] = [];
    flattenAlgolia(child, 0, branch);
    branches.set(child.id, branch);
  }
  const missing = kids.filter((kid) => !branches.has(kid));
  if (missing.length > 0) {
    const budget = { left: 300 };
    const fetched = await pooled(missing, 8, (kid) => firebaseSubtree([kid], 0, budget));
    missing.forEach((kid, i) => branches.set(kid, fetched[i]));
  }
  const comments: CommentInput[] = [];
  for (const kid of kids) {
    comments.push(...(branches.get(kid) ?? []));
    branches.delete(kid);
  }
  // Top-level comments Firebase no longer lists (flagged since) go last.
  for (const branch of branches.values()) comments.push(...branch);
  return { story, comments };
}

interface AlgoliaHit {
  objectID: string;
  title?: string | null;
  story_title?: string | null;
  story_id?: number | null;
  author: string;
  created_at_i: number;
  comment_text?: string | null;
  _tags?: string[];
}

/**
 * The stories posted between two moments (seconds, UTC) that have at least `minPoints` and
 * `minComments`, the most upvoted first.
 */
export async function fetchPosted(from: number, to: number, minPoints: number, minComments: number): Promise<number[]> {
  const filters = encodeURIComponent(
    `created_at_i>=${from},created_at_i<${to},points>=${minPoints},num_comments>=${minComments}`,
  );
  const url = `${ALGOLIA}/search?tags=story&numericFilters=${filters}&hitsPerPage=1000&attributesToRetrieve=points&attributesToHighlight=`;
  const data = await getJson<{ hits: { objectID: string; points?: number | null }[] }>(url, 20_000);
  return data.hits.sort((a, b) => (b.points ?? 0) - (a.points ?? 0)).map((h) => Number(h.objectID));
}

/** Search over all of Hacker News, by Algolia. */
export async function searchRemote(query: string): Promise<SearchHit[]> {
  const url = `${ALGOLIA}/search?query=${encodeURIComponent(query)}&tags=(story,comment)&hitsPerPage=40`;
  const data = await getJson<{ hits: AlgoliaHit[] }>(url, 15_000);
  return data.hits.map((h) => {
    const isComment = h._tags?.includes('comment') ?? false;
    const id = Number(h.objectID);
    const text = isComment ? htmlToText(h.comment_text ?? '') : '';
    return {
      kind: isComment ? 'comment' : 'story',
      root: isComment ? (h.story_id ?? id) : id,
      comment: isComment ? id : null,
      title: (isComment ? h.story_title : h.title) ?? '',
      author: h.author,
      created: h.created_at_i,
      snippet: escapeHtml(text.length > 260 ? `${text.slice(0, 260)}…` : text),
      remote: true,
    } satisfies SearchHit;
  });
}
