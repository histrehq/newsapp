// Plain-text helpers. No dependencies, so they can be tested outside Electron.

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : +name.slice(1);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

/** HN comment or article HTML to plain text, with paragraphs kept as blank lines. */
export function htmlToText(html: string): string {
  const withLinks = html.replace(
    /<a\b[^>]*\bhref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi,
    (_whole, href: string, label: string) => {
      const text = label.replace(/<[^>]+>/g, '');
      // HN shortens long link text with an ellipsis; the href is the useful part.
      return text.endsWith('...') || text === '' ? href : text;
    },
  );
  const spaced = withLinks
    .replace(/<\/?(p|div|br|li|h[1-6]|blockquote|pre|tr)\b[^>]*>/gi, '\n\n')
    .replace(/<[^>]+>/g, '');
  return decodeEntities(spaced)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** A rough token count: enough for an estimate shown before a request is sent. */
export function roughTokens(chars: number): number {
  return Math.ceil(chars / 3.6);
}

/** Pulls the JSON object out of a model reply that may be wrapped in a code fence. */
export function extractJson(reply: string): unknown {
  const start = reply.indexOf('{');
  const end = reply.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('The model returned no JSON object.');
  return JSON.parse(reply.slice(start, end + 1));
}
