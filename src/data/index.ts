// The data process. It owns the database, every network request and the model calls.
// The renderer reaches it over a MessagePort; the main process only hands over the port
// and the API key.

import type { MessagePortMain } from 'electron';
import type {
  Article,
  DataApi,
  DataEvent,
  DataMethod,
  Digest,
  EditionInfo,
  Estimate,
  FeedId,
  Story,
  Thread,
} from '@shared/types';
import { EDITION_FLOOR, EDITION_LAG, EDITION_LATE, EDITION_REACH } from '@shared/types';
import { extractArticle, extractFromHtml, type Rendered } from './article';
import { Store } from './db';
import { callFake } from './fake';
import { fetchFeedIds, fetchPosted, fetchStories, fetchThread, pooled, searchRemote } from './hn';
import { explainModelError, modelFor } from './model';
import { costOf } from './pricing';
import { PROMPT_VERSION, SYSTEM_PROMPT, renderThread } from './prompt';
import { extractJson, roughTokens } from './text';
import { parseSections, renderStories, topicsPrompt, validateTopics } from './topics';
import { DigestError, validateDigest } from './validate';

const FIRST_PAGE = 60;
const FEED_MAX_AGE = 60;
const THREAD_MAX_AGE = 120;
const PREFETCH_COUNT = 30;
const PREFETCH_MAX_AGE = 30 * 60;
const CONTEXT_LIMIT = 900_000;
/** An edition holds at most this many stories. */
const EDITION_SIZE = 40;
/** Fewer stories than this do not make an edition. */
const EDITION_MIN = 5;

const dbPath = process.env.NEWSAPP_DB;
if (!dbPath) throw new Error('NEWSAPP_DB is not set');
const store = new Store(dbPath);
const fakeModel = process.env.NEWSAPP_FAKE_MODEL === '1';
const offline = process.env.NEWSAPP_OFFLINE === '1';
const userAgent = `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome ?? '140.0.0.0'} Safari/537.36`;

let apiKey = '';
const ports = new Set<MessagePortMain>();
const now = (): number => Math.floor(Date.now() / 1000);
const hasKey = (): boolean => fakeModel || apiKey !== '';

function emit(event: DataEvent): void {
  for (const port of ports) port.postMessage({ event });
}

// ---- feeds

const feedsLoading = new Set<FeedId>();
let lastPrefetch = 0;

/** Fetches a list and its first page of stories, stores them and tells the renderer. */
async function loadFeed(feed: FeedId): Promise<number[]> {
  const ids = await fetchFeedIds(feed);
  const first = ids.slice(0, FIRST_PAGE);
  store.saveStories(await fetchStories(first));
  const fetched = store.saveFeed(feed, ids);
  emit({ type: 'feed', feed, stories: store.stories(first), fetched });
  return first;
}

async function refreshFeed(feed: FeedId): Promise<void> {
  if (feedsLoading.has(feed) || offline) return;
  feedsLoading.add(feed);
  try {
    const first = await loadFeed(feed);
    if (feed === 'top') void prefetchThreads(first.slice(0, PREFETCH_COUNT));
  } catch (err) {
    emit({ type: 'feed-error', feed, message: describe(err, 'Hacker News could not be reached.') });
  } finally {
    feedsLoading.delete(feed);
  }
}

/** Fetches the threads most likely to be opened, quietly, so that they open from the cache. */
async function prefetchThreads(ids: number[]): Promise<void> {
  if (now() - lastPrefetch < 5 * 60) return;
  lastPrefetch = now();
  const due = ids.filter((id) => {
    const fetched = store.threadFetched(id);
    return fetched === null || now() - fetched > PREFETCH_MAX_AGE;
  });
  await pooled(due, 2, (id) => refreshThread(id, false));
}

// ---- threads

const threadsLoading = new Map<number, Promise<void>>();
/** Threads opened in this session, with the time they were opened before it. */
const openedBefore = new Map<number, number | null | undefined>();

function buildThread(id: number): Thread | null {
  const story = store.story(id);
  const fetched = store.threadFetched(id);
  if (!story || fetched === null) return null;
  return {
    story,
    comments: store.comments(id),
    fetched,
    previouslyOpened: openedBefore.get(id) ?? null,
  };
}

function refreshThread(id: number, announce: boolean): Promise<void> {
  const running = threadsLoading.get(id);
  if (running) return running;
  const work = (async () => {
    try {
      if (offline) throw new Error('The app is offline.');
      const fetched = await fetchThread(id);
      store.saveStories([fetched.story]);
      store.saveThread(id, fetched.comments);
      if (openedBefore.has(id)) {
        if (openedBefore.get(id) === undefined) openedBefore.set(id, store.visit(id, fetched.story.comments));
        else store.setSeen(id, fetched.story.comments);
      }
      const thread = buildThread(id);
      if (thread && (announce || openedBefore.has(id))) emit({ type: 'thread', id, thread });
      if (openedBefore.has(id)) maybeAutoDistil(id);
    } catch (err) {
      if (announce) {
        emit({ type: 'thread-error', id, message: describe(err, 'The thread could not be loaded.') });
      }
    } finally {
      threadsLoading.delete(id);
    }
  })();
  threadsLoading.set(id, work);
  return work;
}

function openThread(id: number): Thread | null {
  const story = store.story(id);
  // `undefined` marks a thread that is open but not yet in the cache; the visit is
  // recorded once the first fetch has stored its story.
  if (!openedBefore.has(id)) {
    openedBefore.set(id, story ? store.visit(id, story.comments) : undefined);
  }
  const thread = buildThread(id);
  if (!thread || now() - thread.fetched > THREAD_MAX_AGE) void refreshThread(id, true);
  else maybeAutoDistil(id);
  return thread;
}

// ---- articles

const articlesLoading = new Map<number, Promise<Article & { text: string }>>();

// ---- pages rendered by the main process, for sites that refuse a plain request

const renders = new Map<number, (page: Rendered | null) => void>();
let renderSeq = 0;

function renderPage(url: string): Promise<Rendered | null> {
  return new Promise((resolve) => {
    const id = (renderSeq += 1);
    const timer = setTimeout(() => {
      renders.delete(id);
      resolve(null);
    }, 45_000);
    renders.set(id, (page) => {
      clearTimeout(timer);
      renders.delete(id);
      resolve(page);
    });
    process.parentPort.postMessage({ type: 'render', id, url });
  });
}

/**
 * The reader opened a story's original page; the main process sends what the browser held.
 * The whole page is saved, and it becomes the article when reader mode had none, or had
 * much less than this page gives.
 */
function pageVisited(visit: { story: number; url: string; finalUrl: string; html: string }): void {
  const story = store.story(visit.story);
  if (!story || story.url !== visit.url || typeof visit.html !== 'string') return;
  store.savePage(visit.story, visit.url, visit.finalUrl, 'visited', visit.html);
  const held = store.article(visit.story);
  const fresh = extractFromHtml(visit.story, visit.url, visit.html, visit.finalUrl);
  if (fresh.article.status !== 'ok') return;
  if (held?.status === 'ok' && fresh.text.length < held.text.length * 1.5) return;
  store.saveArticle(fresh.article, fresh.text);
  emit({ type: 'article', id: visit.story, article: fresh.article });
}

/** `again` fetches the page once more whatever is cached, when the reader asks for it. */
function ensureArticle(id: number, again = false): Promise<Article & { text: string }> {
  const cached = store.article(id);
  const retry = again || (cached?.status === 'failed' && now() - cached.fetched > 24 * 3600);
  if (cached && !retry) return Promise.resolve(cached);
  const running = articlesLoading.get(id);
  if (running) return running;
  const work = (async () => {
    try {
      const story = store.story(id);
      if (offline) {
        return { story: id, url: story?.url ?? null, status: 'failed' as const, title: '', byline: '', site: '', html: '', reason: 'The app is offline.', fetched: now(), text: '' };
      }
      let { article, text, page } = await extractArticle(id, story?.url ?? null, userAgent, renderPage);
      if (page && article.url) store.savePage(id, article.url, page.finalUrl, page.source, page.html);
      if (article.status !== 'ok' && article.url) {
        // The network gave nothing usable; a page saved earlier may still hold the article.
        const held = store.pageInfo(id);
        const html = held?.url === article.url ? store.pageHtml(id) : null;
        const fromSaved = html && held ? extractFromHtml(id, article.url, html, held.finalUrl) : null;
        if (fromSaved?.article.status === 'ok') ({ article, text } = fromSaved);
      }
      // A failure to reach the site says nothing about the page: keep an article already held,
      // and do not remember the failure, so that the next opening tries again.
      if (article.status !== 'ok' && cached?.status === 'ok') return cached;
      const unreachable = article.status === 'failed' && /could not be reached|too long to answer/.test(article.reason);
      if (!unreachable) store.saveArticle(article, text);
      return { ...article, text };
    } finally {
      articlesLoading.delete(id);
    }
  })();
  articlesLoading.set(id, work);
  return work;
}

// ---- digests

const distilling = new Set<number>();

function maybeAutoDistil(id: number): void {
  const settings = store.settings();
  if (!settings.autoDistil || !hasKey() || distilling.has(id)) return;
  const story = store.story(id);
  if (!story || story.comments < settings.autoDistilMin) return;
  const digest = store.digest(id);
  if (digest) {
    // Run again unprompted only when the thread is half as large again, and by 30 or more.
    const grown = story.comments - digest.snapshotComments;
    if (grown < 30 || story.comments < digest.snapshotComments * 1.5) return;
  }
  void distil(id, 'opened');
}

function estimate(id: number): Estimate {
  const story = store.story(id);
  const comments = store.comments(id);
  if (!story) return { comments: 0, tokens: 0, cost: null };
  const prompt = renderThread(story, comments, store.article(id)?.text ?? '');
  const tokens = roughTokens(SYSTEM_PROMPT.length + prompt.length);
  const output = Math.min(40_000, 1500 + comments.length * 30);
  return {
    comments: comments.length,
    tokens,
    cost: costOf(store.settings().model, { input: tokens, cached: 0, output }, new Date()),
  };
}

/** Why the model may not be called now, or '' when it may. */
function overBudget(): string {
  const budget = store.settings().dailyBudget;
  const spent = store.spend().costDay;
  if (budget <= 0 || spent < budget) return '';
  return `The daily budget of $${budget.toFixed(2)} is used up: the last 24 hours cost $${spent.toFixed(2)}. Raise it in Settings, or wait.`;
}

/** Gets the digest of a thread ready before it is opened, without marking the thread read. */
async function distilAhead(id: number): Promise<void> {
  const settings = store.settings();
  if (!settings.distilAhead || !hasKey() || distilling.has(id) || store.digest(id) || overBudget()) return;
  const fetched = store.threadFetched(id);
  if (fetched === null || now() - fetched > THREAD_MAX_AGE) await refreshThread(id, false);
  const story = store.story(id);
  if (story && story.comments >= settings.autoDistilMin) await distil(id, 'ahead');
}

/** `why` is what set it off: the thread was opened, it is next in the list, or the reader asked. */
async function distil(id: number, why: 'opened' | 'ahead' | 'asked'): Promise<void> {
  if (distilling.has(id)) return;
  const began = Date.now();
  const fail = (message: string): void => {
    store.logEvent('digest.failed', id, { why, message });
    emit({ type: 'digest-error', id, message });
  };
  if (!hasKey()) return fail('Add a DeepSeek API key in Settings to distil threads.');
  const broke = overBudget();
  if (broke) return fail(broke);
  const story = store.story(id);
  const comments = store.comments(id);
  if (!story || comments.length < 3) return fail('This thread has too few comments to distil.');

  distilling.add(id);
  emit({ type: 'digest-progress', id, phase: 'sending', chars: 0 });
  try {
    // The article gives the model context. It is worth a short wait, not a long one.
    const article = await Promise.race([
      ensureArticle(id).catch(() => null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 8000)),
    ]);
    const settings = store.settings();
    const prompt = renderThread(story, comments, article?.text ?? '');
    if (roughTokens(SYSTEM_PROMPT.length + prompt.length) > CONTEXT_LIMIT) {
      return fail('This thread is too large for one request. Distilling in parts is not built yet.');
    }
    const call = fakeModel ? callFake : modelFor(settings.model);
    const refs = comments.map((c) => ({ id: c.id, author: c.author, html: c.html }));

    let lastProblem = '';
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const reply = await call({
        model: settings.model,
        apiKey,
        instructions: SYSTEM_PROMPT,
        prompt,
        thinking: settings.thinking,
        onProgress: (phase, chars) => emit({ type: 'digest-progress', id, phase, chars }),
      });
      const at = new Date();
      const cost = costOf(settings.model, { input: reply.tokensIn, cached: reply.tokensCached, output: reply.tokensOut }, at);
      store.recordSpend(id, settings.model, reply.tokensIn, reply.tokensOut, reply.tokensCached, cost);
      try {
        if (reply.cutOff) throw new DigestError('The reply was cut off before it finished.');
        if (reply.text.trim() === '') throw new DigestError('The model returned an empty reply.');
        const body = validateDigest(extractJson(reply.text), refs);
        const digest: Omit<Digest, 'flagged'> = {
          ...body,
          root: id,
          snapshotComments: Math.max(story.comments, comments.length),
          people: new Set(comments.map((c) => c.author)).size,
          created: Math.floor(at.getTime() / 1000),
          model: settings.model,
          promptVersion: PROMPT_VERSION,
          tokensIn: reply.tokensIn,
          tokensOut: reply.tokensOut,
          tokensCached: reply.tokensCached,
          cost,
        };
        store.saveDigest(digest);
        store.logEvent('digest.made', id, {
          why,
          seconds: Math.round((Date.now() - began) / 1000),
          cost,
          comments: comments.length,
          findings: body.findings.length,
          deeper: body.deeper.length,
          usual: body.usual.length,
          model: settings.model,
        });
        emit({ type: 'digest', id, digest: { ...digest, flagged: [] } });
        return;
      } catch (err) {
        // A reply that is blank or not valid is retried once, as DeepSeek's documentation advises.
        lastProblem = err instanceof Error ? err.message : String(err);
      }
    }
    fail(`The model's reply could not be used. ${lastProblem}`);
  } catch (err) {
    fail(explainModelError(err));
  } finally {
    distilling.delete(id);
  }
}

// ---- editions: the stories of one delivery, fixed once made and grouped by topic

/** When the edition being made was due, or null. */
let editionMaking: number | null = null;

/**
 * The stories of the edition due at `due`. First those posted since the edition before,
 * the most upvoted first. Then, if there is room, older stories no edition has held that
 * have risen since: so that a story which was small when its own edition was made, or
 * whose edition was never made, is still delivered. A story whose thread is too small to
 * distil is in neither: an edition holds discussions, and that one is not one yet.
 */
async function editionStories(previous: number, due: number): Promise<Story[]> {
  const take = async (from: number, to: number, floor: number, room: number): Promise<number[]> => {
    if (room <= 0) return [];
    const ids = await fetchPosted(from, to, floor, store.settings().autoDistilMin);
    const used = store.inEditions(ids);
    return ids.filter((id) => !used.has(id)).slice(0, room);
  };
  const fresh = await take(previous - EDITION_LAG, due - EDITION_LAG, EDITION_FLOOR, EDITION_SIZE);
  const late = await take(due - EDITION_LAG - EDITION_REACH, previous - EDITION_LAG, EDITION_LATE, EDITION_SIZE - fresh.length);
  const ids = [...fresh, ...late];
  store.saveStories(await fetchStories(ids));
  return store
    .stories(ids)
    .filter((s) => s.kind !== 'job')
    .sort((a, b) => b.points - a.points);
}

function editionInfo(due: number, next: number): EditionInfo {
  const edition = store.editionFor(due, next);
  return {
    edition,
    stories: edition ? store.stories(edition.topics.flatMap((t) => t.stories)) : [],
    making: editionMaking !== null && editionMaking >= due && editionMaking < next,
  };
}

async function makeEdition(due: number, next: number, previous: number, replace = false): Promise<void> {
  const fail = (message: string): void => emit({ type: 'edition-error', message });
  if (editionMaking !== null) {
    if (editionMaking !== due) fail('Another edition is being put together. Try again when it is done.');
    return;
  }
  if (due > now()) return fail('That edition is not due yet.');
  if (!hasKey()) return fail('Add a DeepSeek API key in Settings to group stories into topics.');
  const broke = overBudget();
  if (broke) return fail(broke);
  editionMaking = due;
  let problem = '';
  let made = 0;
  try {
    const existing = store.editionFor(due, next);
    if (existing && !replace) {
      made = existing.id;
      return;
    }
    let stories: Story[];
    if (existing) {
      // Made again, an edition keeps its stories; only their sorting is redone.
      stories = store.stories(existing.topics.flatMap((t) => t.stories));
    } else if (offline) {
      problem = 'An edition can only be put together while online.';
      return;
    } else {
      try {
        stories = await editionStories(previous, due);
      } catch (err) {
        problem = describe(err, 'The stories could not be fetched.');
        return;
      }
    }
    if (stories.length < EDITION_MIN) {
      problem = 'Too few stories are waiting to make an edition.';
      return;
    }
    const settings = store.settings();
    const sections = parseSections(settings.sections);
    const call = fakeModel ? callFake : modelFor(settings.model);
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const reply = await call({
        model: settings.model,
        apiKey,
        instructions: topicsPrompt(sections),
        prompt: renderStories(stories),
        // Without thinking the model sorts carelessly; a little is enough.
        thinking: 'low',
        onProgress: () => undefined,
      });
      const cost = costOf(settings.model, { input: reply.tokensIn, cached: reply.tokensCached, output: reply.tokensOut }, new Date());
      store.recordSpend(0, settings.model, reply.tokensIn, reply.tokensOut, reply.tokensCached, cost);
      try {
        const topics = validateTopics(extractJson(reply.text), stories, sections);
        if (existing) store.dropEdition(existing.id);
        made = store.saveEdition(topics, settings.model, existing?.day ?? due);
        store.logEvent('edition.made', null, {
          id: made,
          due,
          stories: stories.length,
          carried: stories.filter((s) => s.created < previous - EDITION_LAG).length,
          topics: topics.length,
          cost,
        });
        problem = '';
        return;
      } catch (err) {
        problem = `The model's grouping could not be used. ${err instanceof Error ? err.message : ''}`;
      }
    }
  } catch (err) {
    problem = explainModelError(err);
  } finally {
    editionMaking = null;
    if (problem) fail(problem);
    else emit({ type: 'edition', id: made });
  }
}

// ---- calls from the renderer

function describe(err: unknown, fallback: string): string {
  if (err instanceof Error && err.name === 'TimeoutError') return 'Hacker News took too long to answer.';
  // What fetch throws when there is no network.
  if (err instanceof TypeError) return 'No connection to Hacker News.';
  return err instanceof Error && err.message ? err.message : fallback;
}

type Handlers = { [M in DataMethod]: (...args: Parameters<DataApi[M]>) => ReturnType<DataApi[M]> | Promise<ReturnType<DataApi[M]>> };

const handlers: Handlers = {
  'feed.get': (feed) => {
    const cached = store.feed(feed);
    if (!cached || now() - cached.fetched > FEED_MAX_AGE) void refreshFeed(feed);
    return {
      stories: cached ? store.stories(cached.ids.slice(0, FIRST_PAGE)) : [],
      fetched: cached?.fetched ?? null,
    };
  },
  'feed.refresh': (feed) => {
    void refreshFeed(feed);
  },
  'feed.more': async (feed, have) => {
    const ids = (store.feed(feed)?.ids ?? []).slice(have, have + 30);
    if (ids.length === 0) return [];
    if (!offline) store.saveStories(await fetchStories(ids));
    return store.stories(ids);
  },
  'thread.open': (id) => openThread(id),
  'thread.refresh': (id) => {
    void refreshThread(id, true);
  },
  'thread.view': (id, view) => store.setView(id, view),
  'thread.lastView': (id) => store.lastView(id),
  'digest.get': (id) => store.digest(id),
  'digest.estimate': (id) => estimate(id),
  'digest.run': (id) => {
    void distil(id, 'asked');
  },
  'digest.running': (id) => distilling.has(id),
  'digest.ahead': (id) => {
    void distilAhead(id).catch(() => undefined);
  },
  'digest.flag': (id, statement, flagged) => {
    const digest = store.digest(id);
    const text = [...(digest?.findings ?? []), ...(digest?.deeper ?? [])].find((s) => s.id === statement)?.text ?? '';
    store.setFlag(id, statement, text, flagged);
  },
  'article.get': async (id, again) => {
    const { text: _text, ...article } = await ensureArticle(id, again === true);
    return article;
  },
  'page.info': (id) => store.pageInfo(id),
  'search.local': (query) => store.search(query),
  'search.remote': (query) => (offline ? [] : searchRemote(query)),
  'star.toggle': (id) => store.toggleStar(id),
  'story.skip': (id, skipped) => store.setSkip(id, skipped),
  'story.unread': (id) => {
    store.forgetVisit(id);
    openedBefore.delete(id);
  },
  'edition.get': (due, next) => editionInfo(due, next),
  'edition.make': (due, next, previous, replace) => {
    void makeEdition(due, next, previous, replace === true);
  },
  'edition.of': (ids) => store.editionOf(ids),
  'event.start': (kind, story, data) => store.startEvent(kind, story, data),
  'event.end': (id, data) => store.endEvent(id, data),
  'event.log': (kind, story, data) => store.logEvent(kind, story, data),
  'event.recent': (limit, prefix) => store.recentEvents(limit, prefix),
  'live.stats': (since) => store.liveStats(since),
  'settings.get': () => store.settings(),
  'settings.set': (patch) => store.saveSettings(patch),
  'spend.total': () => store.spend(),
  'key.present': () => hasKey(),
};

function attach(port: MessagePortMain): void {
  ports.add(port);
  port.on('message', (message) => {
    const { id, method, args } = message.data as { id: number; method: DataMethod; args: unknown[] };
    const handler = handlers[method] as ((...a: unknown[]) => unknown) | undefined;
    if (!handler) {
      port.postMessage({ id, error: `Unknown call: ${method}` });
      return;
    }
    Promise.resolve()
      .then(() => handler(...args))
      .then(
        (result) => port.postMessage({ id, result }),
        (err) => port.postMessage({ id, error: describe(err, 'The call failed.') }),
      );
  });
  port.on('close', () => ports.delete(port));
  port.start();
}

process.parentPort.on('message', (message) => {
  const data = message.data as
    | { type: 'port' }
    | { type: 'key'; value: string }
    | { type: 'rendered'; id: number; page: Rendered | null }
    | { type: 'visited'; story: number; url: string; finalUrl: string; html: string };
  if (data.type === 'port') attach(message.ports[0]);
  if (data.type === 'rendered') renders.get(data.id)?.(data.page);
  if (data.type === 'visited') {
    try {
      pageVisited(data);
    } catch (err) {
      console.error('saving a visited page failed', err);
    }
  }
  if (data.type === 'key') {
    apiKey = data.value;
    emit({ type: 'key', present: hasKey() });
  }
});

process.on('exit', () => store.close());
