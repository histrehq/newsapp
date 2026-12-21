/** "4h", "3d": how long ago a UTC epoch-seconds time was. Drawn in the reader's present. */
export function age(created: number, nowMs: number = Date.now()): string {
  const s = Math.max(0, Math.floor(nowMs / 1000) - created);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d`;
  if (s < 86400 * 365) return `${Math.floor(s / (86400 * 30))}mo`;
  return `${Math.floor(s / (86400 * 365))}y`;
}

export function domain(url: string | null): string {
  if (!url) return '';
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function plural(n: number, one: string, many: string = `${one}s`): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
}

export function money(cost: number | null): string {
  if (cost === null) return 'cost unknown';
  if (cost < 0.005) return 'under 1¢';
  if (cost < 1) return `${Math.round(cost * 100)}¢`;
  return `$${cost.toFixed(2)}`;
}

/** A small sum of money in full: "0.4¢", "12¢", "$1.40". For charts and their tables. */
export function cents(cost: number): string {
  if (cost === 0) return '0';
  if (cost < 0.0005) return 'under 0.1¢';
  if (cost < 0.0995) return `${Number((cost * 100).toFixed(1))}¢`;
  if (cost < 0.995) return `${Math.round(cost * 100)}¢`;
  return `$${cost.toFixed(2)}`;
}

export function tokens(n: number): string {
  if (n < 1000) return `${n}`;
  if (n < 1_000_000) return `${Math.round(n / 1000)}K`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

/** How a finding is backed, as the reader sees it. */
export const BASIS_LABEL: Record<string, string> = {
  'first-hand': 'First-hand',
  sourced: 'Sourced',
  asserted: 'Asserted',
};

/** Editions can be stepped back through for this many days. */
export const EDITION_DAYS = 7;

/** One delivery: when an edition is due. */
export interface Slot {
  /** Seconds, UTC. */
  at: number;
  part: 'morning' | 'evening';
  /** Local midnight of its day. */
  date: Date;
}

function clockTime(hhmm: string, fallback: number): [number, number] {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  return m ? [Math.min(23, Number(m[1])), Math.min(59, Number(m[2]))] : [fallback, 0];
}

/**
 * Every delivery from EDITION_DAYS + 1 days ago to tomorrow, oldest first, in the reader's
 * own time zone. The earlier of the two times is the morning one.
 */
function deliveries(nowMs: number, morningAt: string, eveningAt: string): Slot[] {
  const times = [clockTime(morningAt, 7), clockTime(eveningAt, 17)].sort((a, b) => a[0] * 60 + a[1] - (b[0] * 60 + b[1]));
  const today = new Date(nowMs);
  const out: Slot[] = [];
  for (let shift = -EDITION_DAYS - 1; shift <= 1; shift += 1) {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + shift);
    times.forEach(([h, min], i) => {
      const at = new Date(date.getFullYear(), date.getMonth(), date.getDate(), h, min).getTime() / 1000;
      out.push({ at, part: i === 0 ? 'morning' : 'evening', date });
    });
  }
  return out;
}

/** The deliveries already due, newest first, and those to come, soonest first. */
export function editionSlots(nowMs: number, morningAt: string, eveningAt: string): { due: Slot[]; coming: Slot[] } {
  const all = deliveries(nowMs, morningAt, eveningAt);
  const now = nowMs / 1000;
  return {
    due: all
      .filter((s) => s.at <= now)
      .reverse()
      .slice(0, EDITION_DAYS * 2),
    coming: all.filter((s) => s.at > now),
  };
}

/** "This morning", "Yesterday evening", "Friday morning"; "Tomorrow morning" for one to come. */
export function slotName(slot: Slot, nowMs: number): string {
  const today = new Date(nowMs);
  const days = Math.round(
    (new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime() - slot.date.getTime()) / 86_400_000,
  );
  const day =
    days === 0 ? 'This' : days === 1 ? 'Yesterday' : days === -1 ? 'Tomorrow' : slot.date.toLocaleDateString(undefined, { weekday: 'long' });
  return `${day} ${slot.part}`;
}

export function slotDate(slot: Slot): string {
  return slot.date.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
}

/** A time of day in the reader's zone, such as "5 pm" or "7:30 am". */
export function timeOfDay(seconds: number): string {
  const d = new Date(seconds * 1000);
  const text = d.toLocaleTimeString(undefined, d.getMinutes() === 0 ? { hour: 'numeric' } : { hour: 'numeric', minute: '2-digit' });
  return text.replace(/\s?([AP])M$/, (_all, half: string) => ` ${half.toLowerCase()}m`);
}

/** A length of time in words: "38 minutes", "2 hours". */
export function duration(seconds: number): string {
  if (seconds < 90) return plural(Math.round(seconds), 'second');
  if (seconds < 90 * 60) return plural(Math.round(seconds / 60), 'minute');
  return plural(Math.round(seconds / 360) / 10, 'hour');
}
