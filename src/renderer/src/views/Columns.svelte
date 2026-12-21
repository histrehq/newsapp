<script lang="ts" module>
  export interface Series {
    name: string;
    /** A CSS colour: one of the chart tokens in app.css. */
    color: string;
  }
  export interface Column {
    /** What the column stands for, in full: shown when it is pointed at. */
    label: string;
    /** What is printed under it; empty for none. */
    tick: string;
    /** One value for each series, in their order, stacked from the baseline up. */
    values: number[];
  }
</script>

<script lang="ts">
  // Stacked columns over time: one column to a day or an edition. Thin marks, a rounded
  // data end, a gap in the surface colour between segments, and the values on hover.
  let {
    series,
    columns,
    format,
    whole = false,
    height = 128,
  }: {
    series: Series[];
    columns: Column[];
    format: (n: number) => string;
    /** The values are counts: the axis has no fractions. */
    whole?: boolean;
    height?: number;
  } = $props();

  let width = $state(0);
  let hover = $state<number | null>(null);

  const LEFT = 40;
  const TOP = 6;
  const BOTTOM = 20;
  const GAP = 2;

  const totals = $derived(columns.map((c) => c.values.reduce((a, b) => a + b, 0)));
  const peak = $derived(Math.max(0, ...totals));
  // Two or three clean steps: 1, 2 or 5 times a power of ten.
  const step = $derived.by(() => {
    if (peak <= 0) return whole ? 1 : 0;
    const raw = peak / 3;
    const pow = 10 ** Math.floor(Math.log10(raw));
    const nice = [1, 2, 5, 10].find((m) => m * pow >= raw) ?? 10;
    return whole ? Math.max(1, nice * pow) : nice * pow;
  });
  const top = $derived(step > 0 ? Math.max(1, Math.ceil(peak / step - 1e-9)) * step : 1);
  const ticks = $derived(step > 0 ? Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step) : [0]);

  const plotW = $derived(Math.max(0, width - LEFT));
  const plotH = $derived(height - TOP - BOTTOM);
  const band = $derived(columns.length > 0 ? plotW / columns.length : 0);
  const bar = $derived(Math.max(1, Math.min(24, band - (band > 8 ? 4 : 1))));
  const y = (v: number): number => TOP + plotH - (v / top) * plotH;

  /** The segments of one column, from the baseline up, with the gap between them taken out. */
  function segments(values: number[]): { at: number; y: number; h: number; last: boolean }[] {
    const out: { at: number; y: number; h: number; last: boolean }[] = [];
    let sum = 0;
    values.forEach((v, at) => {
      if (v <= 0) return;
      const y0 = y(sum);
      sum += v;
      out.push({ at, y: y(sum), h: y0 - y(sum), last: false });
    });
    out.forEach((s, i) => {
      s.last = i === out.length - 1;
      // The gap comes off the top of every segment but the last, when there is room for it.
      if (!s.last && s.h > GAP + 1) {
        s.y += GAP;
        s.h -= GAP;
      }
    });
    return out;
  }

  /** A bar squared at the bottom and rounded at the data end. */
  function capped(x: number, yTop: number, w: number, h: number): string {
    const r = Math.min(4, w / 2, h);
    return `M${x} ${yTop + h}V${yTop + r}a${r} ${r} 0 0 1 ${r} ${-r}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}V${yTop + h}z`;
  }

  const tipLeft = $derived(hover === null ? 0 : Math.min(Math.max(LEFT + band * (hover + 0.5), 96), Math.max(96, width - 96)));
</script>

<div class="chart" bind:clientWidth={width} style:height="{height}px">
  {#if width > 0}
    <svg {width} {height} role="img" aria-label="{series.map((s) => s.name).join(', ')}: {columns.length} columns. The same numbers are in the table below.">
      {#each ticks as t (t)}
        <line class={t === 0 ? 'base' : 'grid'} x1={LEFT} x2={width} y1={y(t)} y2={y(t)} />
        <text class="tick" x={LEFT - 8} y={y(t)} dy="0.32em" text-anchor="end">{format(t)}</text>
      {/each}
      {#each columns as column, i (i)}
        {const x = $derived(LEFT + band * i + (band - bar) / 2)}
        {#if hover === i}<rect class="under" x={LEFT + band * i} y={TOP} width={band} height={plotH} />{/if}
        {#each segments(column.values) as s (s.at)}
          {#if s.last}
            <path d={capped(x, s.y, bar, s.h)} fill={series[s.at].color} />
          {:else}
            <rect {x} y={s.y} width={bar} height={s.h} fill={series[s.at].color} />
          {/if}
        {/each}
        {#if column.tick}
          <text class="tick" x={LEFT + band * (i + 0.5)} y={height - 5} text-anchor="middle">{column.tick}</text>
        {/if}
        <!-- The whole band answers the pointer, not only the painted bar. -->
        <rect
          class="hit"
          x={LEFT + band * i}
          y={0}
          width={band}
          {height}
          role="presentation"
          onpointerenter={() => (hover = i)}
          onpointerleave={() => (hover = hover === i ? null : hover)}
        />
      {/each}
    </svg>
    {#if hover !== null && columns[hover]}
      <div class="tip num" style:left="{tipLeft}px">
        <p class="what">{columns[hover].label}</p>
        {#each series as s, at (s.name)}
          <p><span class="key" style:background={s.color}></span><strong>{format(columns[hover].values[at])}</strong> {s.name}</p>
        {/each}
        {#if series.length > 1}<p class="sum"><strong>{format(totals[hover])}</strong> in all</p>{/if}
      </div>
    {/if}
  {/if}
</div>

<style>
  .chart {
    position: relative;
  }
  svg {
    display: block;
  }
  .grid {
    stroke: var(--rule);
    stroke-opacity: 0.6;
  }
  .base {
    stroke: var(--faint);
  }
  .tick {
    fill: var(--muted);
    font: 11px var(--ui);
    font-variant-numeric: tabular-nums;
  }
  .under {
    fill: var(--sunk);
  }
  .hit {
    fill: transparent;
  }
  .tip {
    position: absolute;
    bottom: calc(100% - 2px);
    z-index: 2;
    transform: translateX(-50%);
    width: max-content;
    max-width: 200px;
    padding: 7px 10px 8px;
    border: 1px solid var(--rule);
    border-radius: 6px;
    background: var(--surface);
    box-shadow: 0 8px 22px -12px rgb(0 0 0 / 0.5);
    font-size: 12px;
    color: var(--muted);
    pointer-events: none;
  }
  .tip p {
    margin: 0;
    white-space: nowrap;
  }
  .tip strong {
    color: var(--ink);
    font-weight: 600;
  }
  .tip .what {
    margin-bottom: 3px;
    color: var(--ink);
    font-weight: 600;
  }
  .tip .sum {
    margin-top: 3px;
    padding-top: 3px;
    border-top: 1px solid var(--rule);
  }
  .key {
    display: inline-block;
    width: 10px;
    height: 2px;
    margin-right: 6px;
    vertical-align: middle;
  }
</style>
