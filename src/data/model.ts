import { createDeepSeek } from '@ai-sdk/deepseek';
import { Output, streamText } from 'ai';
import type { Thinking } from '@shared/types';

// The only place that knows which library and which provider answer. To use another
// provider, add a function with the `ModelCall` shape and pick it in `modelFor`.

export interface ModelRequest {
  model: string;
  apiKey: string;
  instructions: string;
  prompt: string;
  thinking: Thinking;
  onProgress: (phase: 'thinking' | 'writing', chars: number) => void;
}

export interface ModelReply {
  text: string;
  tokensIn: number;
  tokensOut: number;
  tokensCached: number;
  cutOff: boolean;
}

export type ModelCall = (request: ModelRequest) => Promise<ModelReply>;

const callDeepSeek: ModelCall = async (request) => {
  const deepseek = createDeepSeek({
    apiKey: request.apiKey,
    // Tests point this at a local server; in normal use it is unset.
    baseURL: process.env.NEWSAPP_DEEPSEEK_URL || undefined,
  });
  let failure: unknown = null;
  let thought = 0;
  const result = streamText({
    model: deepseek(request.model),
    instructions: request.instructions,
    prompt: request.prompt,
    // JSON mode. DeepSeek has no strict schema for replies, so the shape is checked by us.
    output: Output.json(),
    reasoning: request.thinking,
    // Thinking counts as output. A thread of 800 comments has used 45,000 tokens at the highest
    // setting, and a reply cut off is paid for twice; the provider allows far more than this.
    maxOutputTokens: 96_000,
    maxRetries: 2,
    timeout: { totalMs: 15 * 60_000 },
    onError: ({ error }) => {
      failure = error;
    },
    onChunk: ({ chunk }) => {
      const part = chunk as { type: string; text?: string; textDelta?: string };
      if (part.type.startsWith('reasoning')) {
        thought += (part.text ?? part.textDelta ?? '').length;
        request.onProgress('thinking', thought);
      }
    },
  });
  let text = '';
  for await (const delta of result.textStream) {
    text += delta;
    request.onProgress('writing', text.length);
  }
  if (failure) throw failure;
  const [usage, finish] = await Promise.all([result.totalUsage, result.finishReason]);
  return {
    text,
    tokensIn: usage.inputTokens ?? 0,
    tokensOut: usage.outputTokens ?? 0,
    tokensCached: usage.inputTokenDetails?.cacheReadTokens ?? 0,
    cutOff: finish === 'length',
  };
};

export function modelFor(_model: string): ModelCall {
  return callDeepSeek;
}

/** A sentence for the reader about why a model call failed. */
export function explainModelError(err: unknown): string {
  const e = err as { statusCode?: number; message?: string; name?: string };
  if (e?.statusCode === 401) return 'DeepSeek rejected the API key. Check it in Settings.';
  if (e?.statusCode === 402) return 'The DeepSeek account has no balance left.';
  if (e?.statusCode === 429) return 'DeepSeek is rate-limiting this key. Try again in a minute.';
  if (e?.statusCode && e.statusCode >= 500) return `DeepSeek had a server error (${e.statusCode}).`;
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return 'The model took too long to answer.';
  if (/fetch failed|cannot connect|ENOTFOUND|ECONNRE|EAI_AGAIN|network/i.test(e?.message ?? '')) {
    return 'DeepSeek could not be reached. Check the connection.';
  }
  return e?.message ? `The model call failed: ${e.message}` : 'The model call failed.';
}
