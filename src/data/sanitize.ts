import sanitizeHtml from 'sanitize-html';

const SAFE_SCHEMES = ['http', 'https', 'mailto'];

/** HN comment text: a small allow-list, links marked so the renderer opens them outside. */
export function cleanComment(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: ['p', 'a', 'i', 'em', 'b', 'strong', 'pre', 'code', 'br'],
    allowedAttributes: { a: ['href'] },
    allowedSchemes: SAFE_SCHEMES,
    disallowedTagsMode: 'discard',
  });
}

/** Extracted article HTML: a wider list, with relative addresses resolved against the page. */
export function cleanArticle(html: string, pageUrl: string): string {
  const absolute = (value: string | undefined): string | undefined => {
    if (!value) return undefined;
    try {
      const url = new URL(value, pageUrl);
      return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined;
    } catch {
      return undefined;
    }
  };
  return sanitizeHtml(html, {
    allowedTags: [
      'p', 'a', 'i', 'em', 'b', 'strong', 'pre', 'code', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5',
      'h6', 'ul', 'ol', 'li', 'blockquote', 'figure', 'figcaption', 'img', 'table', 'thead',
      'tbody', 'tr', 'th', 'td', 'sup', 'sub', 'kbd', 'dl', 'dt', 'dd', 'del', 'ins', 'mark',
    ],
    allowedAttributes: {
      a: ['href'],
      img: ['src', 'alt', 'width', 'height'],
      th: ['colspan', 'rowspan'],
      td: ['colspan', 'rowspan'],
    },
    allowedSchemes: SAFE_SCHEMES,
    allowedSchemesByTag: { img: ['https'] },
    transformTags: {
      a: (tagName, attribs) => {
        const href = absolute(attribs.href);
        const kept: Record<string, string> = {};
        if (href) kept.href = href;
        return { tagName, attribs: kept };
      },
      img: (tagName, attribs) => {
        const src = absolute(attribs.src);
        const kept: Record<string, string> = src ? { src } : {};
        if (attribs.alt) kept.alt = attribs.alt;
        return { tagName, attribs: kept };
      },
    },
    exclusiveFilter: (frame) => frame.tag === 'img' && !frame.attribs.src,
  });
}
