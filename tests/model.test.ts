import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { explainModelError, modelFor } from '../src/data/model';

// A local server that answers like DeepSeek's chat completions endpoint, so that the call
// through the AI SDK is exercised without a key. It records what it was sent.

let server: Server;
let requests: { path: string; auth: string; body: Record<string, unknown> }[] = [];
let mode: 'ok' | 'unauthorised' = 'ok';

const chunk = (delta: Record<string, unknown>, extra: Record<string, unknown> = {}): string =>
  `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: 'deepseek-flash', choices: [{ index: 0, delta, finish_reason: null }], ...extra })}\n\n`;

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      requests.push({ path: req.url ?? '', auth: req.headers.authorization ?? '', body: JSON.parse(raw) });
      if (mode === 'unauthorised') {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Authentication Fails', type: 'authentication_error' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(chunk({ role: 'assistant', reasoning_content: 'Reading the thread. ' }));
      res.write(chunk({ reasoning_content: 'Two positions.' }));
      res.write(chunk({ content: '{"question": "Q?", ' }));
      res.write(chunk({ content: '"positions": []}' }));
      res.write(
        `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: 'deepseek-flash', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 1200, completion_tokens: 90, total_tokens: 1290, prompt_cache_hit_tokens: 200, prompt_cache_miss_tokens: 1000, completion_tokens_details: { reasoning_tokens: 30 } } })}\n\n`,
      );
      res.end('data: [DONE]\n\n');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  process.env.NEWSAPP_DEEPSEEK_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  delete process.env.NEWSAPP_DEEPSEEK_URL;
  server.close();
});

const request = (thinking: 'none' | 'low' | 'high', progress: string[] = []) => ({
  model: 'deepseek-flash',
  apiKey: 'test-key',
  instructions: 'Reply with json.',
  prompt: 'STORY: T',
  thinking,
  onProgress: (phase: string) => progress.push(phase),
});

describe('the DeepSeek call', () => {
  it('streams the reply and reports tokens', async () => {
    requests = [];
    mode = 'ok';
    const progress: string[] = [];
    const reply = await modelFor('deepseek-flash')(request('low', progress));
    expect(JSON.parse(reply.text)).toEqual({ question: 'Q?', positions: [] });
    expect(reply).toMatchObject({ tokensIn: 1200, tokensOut: 90, tokensCached: 200, cutOff: false });
    expect(progress).toContain('thinking');
    expect(progress).toContain('writing');

    const sent = requests[0];
    expect(sent.path).toBe('/chat/completions');
    expect(sent.auth).toBe('Bearer test-key');
    expect(sent.body).toMatchObject({ model: 'deepseek-flash', stream: true, response_format: { type: 'json_object' } });
    expect(sent.body).toMatchObject({ thinking: { type: 'enabled' }, reasoning_effort: 'low' });
  });

  it('turns thinking off when asked', async () => {
    requests = [];
    mode = 'ok';
    await modelFor('deepseek-flash')(request('none'));
    expect(requests[0].body.thinking).toEqual({ type: 'disabled' });
  });

  it('explains a rejected key', async () => {
    mode = 'unauthorised';
    const failure = await modelFor('deepseek-flash')(request('low')).then(
      () => null,
      (err: unknown) => err,
    );
    expect(failure).not.toBeNull();
    expect(explainModelError(failure)).toBe('DeepSeek rejected the API key. Check it in Settings.');
  });
});
