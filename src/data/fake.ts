import type { ModelCall } from './model';

// A stand-in for the model, used only when NEWSAPP_FAKE_MODEL is set, so that the digest
// view and the topics list can be exercised in tests without a key. It does not summarise anything:
// it turns the first sentences of real comments into statements.

export const callFake: ModelCall = async (request) => {
  if (request.prompt.startsWith('STORIES')) {
    // Deal the stories out over the first three sections: meaningless, but stable and well-formed.
    const titles = [...request.prompt.matchAll(/^(\d+)\. (.)/gm)];
    const names = [...request.instructions.matchAll(/^- ([^:\n]+)/gm)].map((m) => m[1].trim()).slice(0, 3);
    const buckets = new Map<string, number[]>();
    for (const t of titles) {
      const key = names[Number(t[1]) % names.length];
      buckets.set(key, [...(buckets.get(key) ?? []), Number(t[1])]);
    }
    const topics = [...buckets].map(([label, stories]) => ({ label, stories }));
    return { text: JSON.stringify({ topics }), tokensIn: 400, tokensOut: 120, tokensCached: 0, cutOff: false };
  }
  const heads = [...request.prompt.matchAll(/^#(\d+) by (\S+?)(?:, reply to #(\d+))?\n([^\n]*)/gm)];
  const top = heads.filter((h) => !h[3]);
  const firstSentence = (s: string): string => (s.split(/(?<=[.!?])\s/)[0] ?? s).slice(0, 220);
  const under = (h: RegExpMatchArray, n: number): number[] =>
    heads.filter((x) => x[3] === h[1]).map((x) => Number(x[1])).slice(0, n);
  const bases = ['first-hand', 'sourced', 'asserted'];
  const reply = {
    gist: `${firstSentence(top[0]?.[4] ?? 'Nothing was said.')} This is a stand-in digest made without a model.`,
    findings: top.slice(0, 4).map((h, i) => ({
      text: firstSentence(h[4]),
      basis: bases[i % bases.length],
      corrects: i === 0,
      dispute: i === 1 ? firstSentence(heads.find((x) => x[3] === h[1])?.[4] ?? '') : '',
      comments: [Number(h[1]), ...under(h, i * 3)],
    })),
    deeper: top.slice(4, 6).map((h) => ({ text: firstSentence(h[4]), comments: [Number(h[1])] })),
    usual: top.slice(6, 9).map((h) => ({
      label: firstSentence(h[4]).split(' ').slice(0, 5).join(' '),
      line: firstSentence(h[4]),
      comments: [Number(h[1]), ...under(h, 20)],
    })),
    rest: top.slice(9, 13).map((h) => ({
      label: firstSentence(h[4]).split(' ').slice(0, 4).join(' '),
      comments: [Number(h[1]), ...under(h, 20)],
    })),
    none: heads.slice(-6).map((h) => Number(h[1])),
  };
  for (let i = 1; i <= 3; i += 1) {
    await new Promise((r) => setTimeout(r, 150));
    request.onProgress(i < 2 ? 'thinking' : 'writing', i * 400);
  }
  return { text: JSON.stringify(reply), tokensIn: 1000, tokensOut: 300, tokensCached: 0, cutOff: false };
};
