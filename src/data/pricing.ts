// US dollars per million tokens, from api-docs.deepseek.com/quick_start/pricing, read 2026-12-19.

interface Price {
  input: number;
  cached: number;
  output: number;
}

const OFF_PEAK: Record<string, Price> = {
  'deepseek-flash': { input: 0.15, cached: 0.003, output: 0.6 },
  'deepseek-v4-pro': { input: 0.66, cached: 0.022, output: 1.98 },
};

/** DeepSeek doubles its prices 01:00–04:00 and 06:00–10:00 UTC on weekdays. Holidays are not modelled. */
export function isPeak(at: Date): boolean {
  const day = at.getUTCDay();
  const hour = at.getUTCHours();
  return day >= 1 && day <= 5 && ((hour >= 1 && hour < 4) || (hour >= 6 && hour < 10));
}

export function costOf(
  model: string,
  tokens: { input: number; cached: number; output: number },
  at: Date,
): number | null {
  const price = OFF_PEAK[model];
  if (!price) return null;
  const factor = isPeak(at) ? 2 : 1;
  const fresh = Math.max(0, tokens.input - tokens.cached);
  return (
    (factor * (fresh * price.input + tokens.cached * price.cached + tokens.output * price.output)) /
    1_000_000
  );
}
