import { describe, expect, it } from 'vitest';
import { DigestError, countOnce, validateDigest } from '../src/data/validate';

// Five comments by four people; the model refers to them as 1..5.
const comments = [
  { id: 101, author: 'ann', html: 'X has F.' },
  { id: 102, author: 'bob', html: 'See <a href="https://example.com/paper?a=1&amp;b=2">example.com/paper...</a>' },
  { id: 103, author: 'ann', html: 'Also <a href="mailto:x@example.com">mail</a>' },
  { id: 104, author: 'cy', html: 'No.' },
  { id: 105, author: 'dee', html: 'lol' },
];

const reply = (over: Record<string, unknown> = {}) => ({
  gist: 'A post about X. Commenters who ran it say it holds up.',
  findings: [
    { text: 'X has F since version 3.', basis: 'sourced', corrects: true, dispute: '', comments: [1, 3] },
    { text: 'One engineer ran X for two years.', basis: 'first-hand', dispute: 'A reply says it was one year.', comments: [2] },
  ],
  deeper: [{ text: 'The paper on X.', comments: [2, 3] }],
  usual: [{ label: 'Whether X is hype.', line: 'Some say yes, some say no.', comments: [4] }],
  rest: [{ label: 'The logo', comments: [4] }],
  none: [5],
  ...over,
});

describe('validateDigest', () => {
  it('maps comment numbers to ids and counts distinct people', () => {
    const d = validateDigest(reply(), comments);
    expect(d.format).toBe(2);
    expect(d.findings.map((f) => f.id)).toEqual(['f1', 'f2']);
    expect(d.findings[0]).toMatchObject({ comments: [101, 103], people: 1, basis: 'sourced', corrects: true });
    expect(d.findings[1]).toMatchObject({ comments: [102], corrects: false, dispute: 'A reply says it was one year.' });
    // An argument of one comment is not a usual argument: it is listed with the rest.
    expect(d.usual).toEqual([]);
    expect(d.rest[0]).toMatchObject({ id: 'r1', label: 'The logo', line: '' });
    expect(d.rest[1]).toMatchObject({ id: 'u1', label: 'Whether X is hype', line: '', comments: [104], people: 1 });
    expect(d.noContent).toEqual([105]);
    expect(d.notSummarised).toEqual([]);
  });

  it('counts a comment once: not in a usual argument when it carries a finding', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ id: 201 + i, author: `p${i}`, html: 'x' }));
    const d = validateDigest(
      reply({
        findings: [{ text: 'A fact.', basis: 'asserted', comments: [1, 2] }],
        deeper: [],
        usual: [
          { label: 'The same two again', line: 'Said twice.', comments: [1, 2] },
          { label: 'A real argument', line: 'Both sides.', comments: [2, 3, 4, 5, 6] },
          { label: 'A short one', line: 'Two people.', comments: [7, 8] },
        ],
        rest: [{ label: 'Other', comments: [5, 9] }],
        none: [],
      }),
      many,
    );
    expect(d.usual.map((g) => [g.label, g.comments, g.people])).toEqual([['A real argument', [203, 204, 205, 206], 4]]);
    expect(d.rest.map((g) => [g.label, g.line, g.comments])).toEqual([
      ['Other', '', [209]],
      ['A short one', '', [207, 208]],
    ]);
    expect(d.notSummarised).toEqual([]);
    // Doing it again changes nothing, so it is safe on a stored digest.
    expect(countOnce(d)).toEqual(d);
  });

  it('keeps the order the model gave the findings', () => {
    const d = validateDigest(
      reply({
        findings: [
          { text: 'Said by one.', comments: [4] },
          { text: 'Said by many.', comments: [1, 2, 4, 5] },
        ],
      }),
      comments,
    );
    expect(d.findings.map((f) => f.text)).toEqual(['Said by one.', 'Said by many.']);
  });

  it('reads links from the comments, not from the model', () => {
    const d = validateDigest(
      reply({ deeper: [{ text: 'The paper on X.', url: 'https://evil.example/', comments: [2, 3] }] }),
      comments,
    );
    expect(d.deeper[0].links).toEqual(['https://example.com/paper?a=1&b=2']);
  });

  it('drops a finding with no text or no real comment, and counts what it dropped', () => {
    const d = validateDigest(
      reply({
        findings: [
          { text: 'Real.', comments: [1, 99, '#2', 'x'] },
          { text: '', comments: [1] },
          { text: 'Untraceable.', comments: [42] },
        ],
      }),
      comments,
    );
    expect(d.findings).toHaveLength(1);
    expect(d.findings[0].comments).toEqual([101, 102]);
    expect(d.dropped.findings).toBe(2);
    expect(d.dropped.ids).toBe(3);
  });

  it('takes an unknown basis as asserted and accepts close spellings', () => {
    const d = validateDigest(
      reply({
        findings: [
          { text: 'A.', basis: 'First hand', comments: [1] },
          { text: 'B.', basis: 'vibes', comments: [2] },
        ],
      }),
      comments,
    );
    expect(d.findings.map((f) => f.basis)).toEqual(['first-hand', 'asserted']);
  });

  it('keeps at most eight findings', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ text: `Finding ${i}.`, comments: [1] }));
    const d = validateDigest(reply({ findings: many }), comments);
    expect(d.findings).toHaveLength(8);
    expect(d.dropped.findings).toBe(4);
  });

  it('lists comments that nothing refers to as not summarised', () => {
    const d = validateDigest(reply({ usual: [], rest: [], none: [] }), comments);
    expect(d.notSummarised).toEqual([104, 105]);
  });

  it('does not call a cited comment empty', () => {
    const d = validateDigest(reply({ none: [1, 5] }), comments);
    expect(d.noContent).toEqual([105]);
  });

  it('accepts a thread with nothing worth knowing', () => {
    const d = validateDigest({ gist: 'A short thread of jokes.', none: [1, 2, 3, 4, 5] }, comments);
    expect(d.findings).toEqual([]);
    expect(d.noContent).toHaveLength(5);
  });

  it('refuses a reply with no gist', () => {
    expect(() => validateDigest(reply({ gist: '' }), comments)).toThrow(DigestError);
    expect(() => validateDigest([], comments)).toThrow(DigestError);
  });
});
