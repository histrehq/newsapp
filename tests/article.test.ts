import { afterEach, describe, expect, it, vi } from 'vitest';
import { extractArticle } from '../src/data/article';

const PAGE = `<html><head><title>On tides</title></head><body><article><h1>On tides</h1>${'<p>The tide comes in twice a day, and the harbour master keeps a table of it by the door. </p>'.repeat(12)}</article></body></html>`;
const respond = (status: number, body: string, type = 'text/html'): Response =>
  new Response(body, { status, headers: { 'content-type': type } });

afterEach(() => vi.unstubAllGlobals());

describe('extractArticle', () => {
  it('extracts from a plain request without rendering', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respond(200, PAGE)));
    const render = vi.fn(async () => null);
    const { article, text } = await extractArticle(1, 'https://example.com/tides', 'ua', render);
    expect(article.status).toBe('ok');
    expect(text).toContain('harbour master');
    expect(render).not.toHaveBeenCalled();
  });

  it('keeps a formula once, as its TeX source', async () => {
    const formula =
      '<span class="katex"><span class="katex-mathml"><math><semantics><mrow><mi>y</mi><mn>2</mn></mrow>' +
      '<annotation encoding="application/x-tex">y^2 = x^3</annotation></semantics></math></span>' +
      '<span class="katex-html" aria-hidden="true">y2=x3</span></span>';
    vi.stubGlobal('fetch', vi.fn(async () => respond(200, PAGE.replace('<h1>On tides</h1>', `<h1>On tides</h1><p>Curves of the form ${formula} are meant.</p>`))));
    const { text } = await extractArticle(1, 'https://example.com/tides', 'ua');
    expect(text).toContain('Curves of the form y^2 = x^3 are meant.');
  });

  it('renders the page when the site refuses a plain request', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respond(403, 'Just a moment...')));
    const render = vi.fn(async (url: string) => ({ html: PAGE, url }));
    const { article } = await extractArticle(1, 'https://example.com/tides', 'ua', render);
    expect(render).toHaveBeenCalledWith('https://example.com/tides');
    expect(article).toMatchObject({ status: 'ok', title: 'On tides', site: 'example.com' });
  });

  it('renders the page when a plain request gives no text', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respond(200, '<html><body><div id="root"></div></body></html>')));
    const { article } = await extractArticle(1, 'https://example.com/app', 'ua', async (url) => ({ html: PAGE, url }));
    expect(article.status).toBe('ok');
  });

  it('keeps the first reason when rendering does no better', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respond(403, '')));
    const { article } = await extractArticle(1, 'https://example.com/x', 'ua', async () => null);
    expect(article).toMatchObject({ status: 'failed', reason: 'The site answered 403.' });
  });

  it('does not render a PDF, a missing page or a private address', async () => {
    const render = vi.fn(async () => null);
    vi.stubGlobal('fetch', vi.fn(async () => respond(200, '%PDF', 'application/pdf')));
    expect((await extractArticle(1, 'https://example.com/a.pdf', 'ua', render)).article.reason).toBe('The link is a PDF.');
    vi.stubGlobal('fetch', vi.fn(async () => respond(404, '')));
    expect((await extractArticle(1, 'https://example.com/gone', 'ua', render)).article.reason).toBe('The site answered 404.');
    const fetched = vi.fn(async () => respond(200, PAGE));
    vi.stubGlobal('fetch', fetched);
    expect((await extractArticle(1, 'http://192.168.1.1/admin', 'ua', render)).article.status).toBe('failed');
    expect((await extractArticle(1, 'http://[::1]:8080/', 'ua', render)).article.status).toBe('failed');
    expect(fetched).not.toHaveBeenCalled();
    expect(render).not.toHaveBeenCalled();
  });
});
