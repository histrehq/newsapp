import { Readability } from '@mozilla/readability';
import { parseHTML } from 'linkedom';
import { isPrivateHost } from '@shared/hosts';
import type { Article, PageSource } from '@shared/types';
import { cleanArticle } from './sanitize';

const MAX_BYTES = 6 * 1024 * 1024;
const MIN_TEXT = 500;

const failed = (story: number, url: string | null, reason: string): { article: Article; text: string } => ({
  article: {
    story,
    url,
    status: url ? 'failed' : 'none',
    title: '',
    byline: '',
    site: '',
    html: '',
    reason,
    fetched: Math.floor(Date.now() / 1000),
  },
  text: '',
});

/** `page` is the whole page the article was extracted from, when there was one. */
type Result = { article: Article; text: string; page?: { html: string; finalUrl: string; source: PageSource } };

/** A page as a browser rendered it: its HTML after scripts ran, and where it ended up. */
export interface Rendered {
  html: string;
  url: string;
}
export type Render = (url: string) => Promise<Rendered | null>;

/** Failures a real browser may get past: a challenge for automated clients, or a page drawn by script. */
const WORTH_RENDERING = /^The site answered (401|403|429|503)\.$|^No article text/;

/** Extracts the article from a page's HTML. Never throws. */
export function extractFromHtml(story: number, url: string, html: string, finalUrl: string): Result {
  try {
    const { document } = parseHTML(html);
    // A formula drawn by KaTeX or MathML is there twice, once for the eye and once for
    // screen readers, and reads as both run together. Its TeX source is kept instead.
    for (const selector of ['.katex', 'math']) {
      for (const formula of document.querySelectorAll(selector)) {
        const tex = formula.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim();
        if (tex) formula.replaceWith(document.createTextNode(tex));
      }
    }
    const parsed = new Readability(document as unknown as Document).parse();
    const text = (parsed?.textContent ?? '').replace(/\s+\n/g, '\n').trim();
    if (!parsed?.content || text.length < MIN_TEXT) {
      return failed(story, url, 'No article text could be extracted from this page.');
    }
    return {
      article: {
        story,
        url,
        status: 'ok',
        title: parsed.title ?? '',
        byline: parsed.byline ?? '',
        site: parsed.siteName ?? new URL(finalUrl).hostname.replace(/^www\./, ''),
        html: cleanArticle(parsed.content, finalUrl),
        reason: '',
        fetched: Math.floor(Date.now() / 1000),
      },
      text,
    };
  } catch {
    return failed(story, url, 'No article text could be extracted from this page.');
  }
}

async function fetchAndExtract(story: number, url: string, target: URL, userAgent: string): Promise<Result> {
  try {
    const res = await fetch(target, {
      headers: {
        'user-agent': userAgent,
        accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
        'accept-language': 'en',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return failed(story, url, `The site answered ${res.status}.`);
    const type = res.headers.get('content-type') ?? '';
    if (!/html|xml/i.test(type)) {
      const what = /pdf/i.test(type) ? 'a PDF' : /video|audio|image/i.test(type) ? 'a media file' : 'not a web page';
      return failed(story, url, `The link is ${what}.`);
    }
    if (Number(res.headers.get('content-length') ?? 0) > MAX_BYTES) {
      return failed(story, url, 'The page is too large to extract.');
    }
    const html = await res.text();
    if (html.length > MAX_BYTES) return failed(story, url, 'The page is too large to extract.');
    const result = extractFromHtml(story, url, html, res.url || url);
    return result.article.status === 'ok' ? { ...result, page: { html, finalUrl: res.url || url, source: 'fetched' } } : result;
  } catch (err) {
    const timedOut = err instanceof Error && err.name === 'TimeoutError';
    return failed(story, url, timedOut ? 'The site took too long to answer.' : 'The site could not be reached.');
  }
}

/**
 * Fetches a story's page and extracts its article. When the plain request is refused or
 * the page has no text until its scripts run, `render` loads it in a browser and the
 * article is extracted from that. Never throws: a failure is a result.
 */
export async function extractArticle(
  story: number,
  url: string | null,
  userAgent: string,
  render?: Render,
): Promise<Result> {
  if (!url) return failed(story, null, 'This story has no link.');
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return failed(story, url, 'The link is not a valid address.');
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    return failed(story, url, 'The link is not a web page.');
  }
  if (isPrivateHost(target.hostname)) {
    return failed(story, url, 'The link points to a private address.');
  }

  const plain = await fetchAndExtract(story, url, target, userAgent);
  if (plain.article.status === 'ok' || !render || !WORTH_RENDERING.test(plain.article.reason)) return plain;

  const rendered = await render(url).catch(() => null);
  if (!rendered || rendered.html.length > MAX_BYTES) return plain;
  const second = extractFromHtml(story, url, rendered.html, rendered.url || url);
  // When the browser fared no better, the first reason is the more telling one.
  return second.article.status === 'ok'
    ? { ...second, page: { html: rendered.html, finalUrl: rendered.url || url, source: 'rendered' } }
    : plain;
}
