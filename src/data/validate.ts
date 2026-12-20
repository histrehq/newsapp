import {
  BASES,
  DIGEST_FORMAT,
  type Basis,
  type DigestBody,
  type Finding,
  type Group,
  type Pointer,
} from '@shared/types';
import { decodeEntities } from './text';

export interface CommentRef {
  id: number;
  author: string;
  /** Sanitised HTML of the comment; links offered in it are read from here. */
  html?: string;
}

export class DigestError extends Error {}

/** More than the prompt allows, so that one extra item is kept and a runaway list is not. */
const MAX_FINDINGS = 8;
const MAX_POINTERS = 6;
const MAX_USUAL = 10;
/** A usual argument has at least this many comments of its own; a smaller one is listed with the rest. */
const MIN_USUAL = 3;
const MAX_LINKS = 3;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown): string =>
  typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '';

const BASIS_ALIASES: Record<string, Basis> = {
  firsthand: 'first-hand',
  'first hand': 'first-hand',
  experience: 'first-hand',
  source: 'sourced',
  cited: 'sourced',
};

function linksIn(html: string): string[] {
  return [...html.matchAll(/<a\b[^>]*\bhref="([^"]*)"/gi)]
    .map((m) => decodeEntities(m[1]))
    .filter((url) => /^https?:\/\//i.test(url));
}

/**
 * Makes every comment count once, so that the digest does not say a thing twice. A comment
 * that carries a finding or a pointer is taken out of the usual arguments, and one in a
 * usual argument out of the rest. A usual argument left with fewer than three comments is
 * listed with the rest, without its sentence. Applied to a new digest, and to stored ones
 * when they are read, since those were made before this rule.
 */
export function countOnce<T extends Pick<DigestBody, 'findings' | 'deeper' | 'usual' | 'rest'>>(body: T): T {
  const taken = new Set([...body.findings, ...body.deeper].flatMap((s) => s.comments));
  const usual: Group[] = [];
  const small: Group[] = [];
  for (const g of body.usual) {
    const own = g.comments.filter((id) => !taken.has(id));
    if (own.length >= MIN_USUAL) usual.push({ ...g, comments: own });
    else if (own.length > 0) small.push({ ...g, line: '', comments: own });
  }
  for (const g of usual) g.comments.forEach((id) => taken.add(id));
  const rest: Group[] = [];
  for (const g of [...body.rest, ...small]) {
    const own = g.comments.filter((id) => !taken.has(id));
    if (own.length > 0) rest.push({ ...g, comments: own });
  }
  usual.sort((a, b) => b.comments.length - a.comments.length);
  return { ...body, usual, rest };
}

/**
 * Checks a model reply against the thread it was made from and keeps only what can be
 * traced to a real comment. The model refers to comments by their 1-based position in
 * `comments`; the result uses HN ids.
 */
export function validateDigest(raw: unknown, comments: CommentRef[]): DigestBody {
  if (!isRecord(raw)) throw new DigestError('The reply is not a JSON object.');
  const gist = text(raw.gist);
  if (!gist) throw new DigestError('The reply has no gist.');

  const dropped = { findings: 0, pointers: 0, groups: 0, ids: 0 };
  const byId = new Map(comments.map((c) => [c.id, c]));
  const cited = new Set<number>();

  const toIds = (v: unknown): number[] => {
    const out = new Set<number>();
    for (const item of list(v)) {
      const n = typeof item === 'number' ? item : parseInt(text(item).replace(/^\D+/, ''), 10);
      if (Number.isInteger(n) && n >= 1 && n <= comments.length) out.add(comments[n - 1].id);
      else dropped.ids += 1;
    }
    return [...out];
  };
  const people = (ids: Iterable<number>): number => {
    const authors = new Set<string>();
    for (const id of ids) authors.add(byId.get(id)?.author ?? '');
    return authors.size;
  };
  const cite = (ids: number[]): number[] => {
    ids.forEach((id) => cited.add(id));
    return ids;
  };

  const findings: Finding[] = [];
  for (const f of list(raw.findings)) {
    const body = isRecord(f) ? text(f.text) : '';
    const ids = isRecord(f) ? toIds(f.comments) : [];
    if (!isRecord(f) || !body || ids.length === 0 || findings.length >= MAX_FINDINGS) {
      dropped.findings += 1;
      continue;
    }
    const basis = text(f.basis).toLowerCase();
    findings.push({
      id: `f${findings.length + 1}`,
      text: body,
      basis: BASES.includes(basis as Basis) ? (basis as Basis) : (BASIS_ALIASES[basis] ?? 'asserted'),
      corrects: f.corrects === true,
      dispute: text(f.dispute),
      comments: cite(ids),
      people: people(ids),
    });
  }

  const deeper: Pointer[] = [];
  for (const d of list(raw.deeper)) {
    const body = isRecord(d) ? text(d.text) : '';
    const ids = isRecord(d) ? toIds(d.comments) : [];
    if (!body || ids.length === 0 || deeper.length >= MAX_POINTERS) {
      dropped.pointers += 1;
      continue;
    }
    // The links are read from the comments themselves, never taken from the model.
    const links = [...new Set(ids.flatMap((id) => linksIn(byId.get(id)?.html ?? '')))];
    deeper.push({ id: `d${deeper.length + 1}`, text: body, links: links.slice(0, MAX_LINKS), comments: cite(ids) });
  }

  const groups = (v: unknown, prefix: string, max: number): Group[] => {
    const out: Group[] = [];
    for (const g of list(v)) {
      const label = isRecord(g) ? text(g.label).replace(/[.:]$/, '') : '';
      const ids = isRecord(g) ? toIds(g.comments) : [];
      if (!isRecord(g) || !label || ids.length === 0 || out.length >= max) {
        dropped.groups += 1;
        continue;
      }
      out.push({
        id: `${prefix}${out.length + 1}`,
        label,
        line: text(g.line),
        comments: cite(ids),
        people: people(ids),
      });
    }
    return out.sort((a, b) => b.comments.length - a.comments.length);
  };
  const once = countOnce({ findings, deeper, usual: groups(raw.usual, 'u', MAX_USUAL), rest: groups(raw.rest, 'r', Infinity) });
  const recount = (g: Group): Group => ({ ...g, people: people(g.comments) });
  const usual = once.usual.map(recount);
  const rest = once.rest.map(recount);

  const noContent = toIds(raw.none).filter((id) => !cited.has(id));
  const accounted = new Set([...cited, ...noContent]);
  const notSummarised = comments.map((c) => c.id).filter((id) => !accounted.has(id));

  return { format: DIGEST_FORMAT, gist, findings, deeper, usual, rest, noContent, notSummarised, dropped };
}
