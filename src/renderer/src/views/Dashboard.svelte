<script lang="ts">
  import { sectionParts, type Stats } from '@shared/types';
  import { cents, duration, plural } from '../lib/format';
  import { api, app } from '../lib/state.svelte';
  import Columns, { type Column, type Series } from './Columns.svelte';

  const RANGES = [7, 14, 30];
  let range = $state(14);
  let stats = $state.raw<Stats | null>(null);
  /** The local midnight each day of the period begins at, oldest first. */
  let dates = $state.raw<Date[]>([]);
  let numbers = $state(false);

  // The reader's own days: the data process is handed where each begins, in UTC seconds.
  $effect(() => {
    const today = new Date();
    const starts = Array.from({ length: range + 1 }, (_, i) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - range + 1 + i));
    void api.call('stats.get', starts.map((d) => d.getTime() / 1000)).then((s) => {
      // What is shown stays until the new period has arrived.
      stats = s;
      dates = starts.slice(0, -1);
    });
  });

  const every = $derived(range <= 7 ? 1 : range <= 14 ? 2 : 5);
  const dayLabel = (d: Date): string => d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  const short = (d: Date): string => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  /** Under every column, or every second or fifth counting back from today; the first with its month. */
  function dayTick(d: Date, i: number, count: number): string {
    if ((count - 1 - i) % every !== 0) return '';
    if (range <= 7) return d.toLocaleDateString(undefined, { weekday: 'short' });
    return i < every || d.getDate() <= every ? short(d) : String(d.getDate());
  }
  const byDay = (values: (i: number) => number[]): Column[] =>
    dates.map((d, i) => ({ label: dayLabel(d), tick: dayTick(d, i, dates.length), values: values(i) }));
  const sum = (values: number[]): number => values.reduce((a, b) => a + b, 0);

  const days = $derived(stats && stats.days.length === dates.length ? stats.days : []);

  // ---- reading
  const READING: Series[] = [
    { name: 'Digest', color: 'var(--s1)' },
    { name: 'Comments', color: 'var(--s2)' },
    { name: 'Article', color: 'var(--s3)' },
  ];
  const reading = $derived(byDay((i) => [days[i].reading.digest / 60, days[i].reading.original / 60, days[i].reading.article / 60]));
  const readSeconds = $derived(sum(days.map((d) => d.reading.digest + d.reading.original + d.reading.article)));
  const readDays = $derived(days.filter((d) => d.threads > 0).length);
  const minutes = (n: number): string => (n === 0 ? '0' : n < 1 ? 'under 1 min' : `${Math.round(n)} min`);

  // ---- editions
  const EDITIONS: Series[] = [
    { name: 'Read', color: 'var(--s1)' },
    { name: 'Skipped', color: 'var(--s2)' },
    { name: 'Left', color: 'var(--s0)' },
  ];
  const editionName = (day: number): string => {
    const d = new Date(day * 1000);
    return `${d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}, ${d.getHours() < 12 ? 'morning' : 'evening'}`;
  };
  const editions = $derived.by((): Column[] => {
    const list = stats?.editions ?? [];
    let last = '';
    let dayIndex = -1;
    return list.map((e) => {
      const d = new Date(e.day * 1000);
      const date = d.toDateString();
      const first = date !== last;
      if (first) dayIndex += 1;
      last = date;
      return {
        label: editionName(e.day),
        tick: first && dayIndex % every === 0 ? (dayIndex === 0 ? short(d) : String(d.getDate())) : '',
        values: [e.read, e.skipped, e.stories - e.read - e.skipped],
      };
    });
  });
  const finished = $derived((stats?.editions ?? []).filter((e) => e.read + e.skipped === e.stories).length);
  const editionStories = $derived(sum((stats?.editions ?? []).map((e) => e.stories)));
  const editionDone = $derived(sum((stats?.editions ?? []).map((e) => e.read + e.skipped)));
  const count = (n: number): string => n.toLocaleString('en-US');

  // ---- sections
  // The largest sections; the long tail of small ones is one row.
  const SECTIONS_SHOWN = 12;
  const sections = $derived.by(() => {
    const all = stats?.sections ?? [];
    if (all.length <= SECTIONS_SHOWN + 1) return all;
    const tail = all.slice(SECTIONS_SHOWN);
    return [
      ...all.slice(0, SECTIONS_SHOWN),
      {
        label: `${tail.length} smaller sections`,
        stories: sum(tail.map((s) => s.stories)),
        read: sum(tail.map((s) => s.read)),
        skipped: sum(tail.map((s) => s.skipped)),
      },
    ];
  });
  const widest = $derived(Math.max(1, ...sections.map((s) => s.stories)));
  const sectionName = (label: string): string => {
    const { main, sub } = sectionParts(label);
    return sub ? `${main}: ${sub}` : main;
  };

  // ---- the front page
  const VISITS: Series[] = [
    { name: 'A story opened', color: 'var(--s1)' },
    { name: 'Nothing opened', color: 'var(--s2)' },
  ];
  const visits = $derived(byDay((i) => [days[i].visits - days[i].visitsEmpty, days[i].visitsEmpty]));
  const visitCount = $derived(sum(days.map((d) => d.visits)));
  const visitEmpty = $derived(sum(days.map((d) => d.visitsEmpty)));
  const visitSeconds = $derived(sum(days.map((d) => d.visitSeconds)));
  const refreshes = $derived(sum(days.map((d) => d.refreshes)));

  // ---- cost
  const COST: Series[] = [
    { name: 'Digests made ahead', color: 'var(--s1)' },
    { name: 'Digests on opening', color: 'var(--s2)' },
    { name: 'Sorting editions', color: 'var(--s3)' },
  ];
  const cost = $derived(byDay((i) => [days[i].costAhead, days[i].costOpened, days[i].costSorting]));
  const costTotal = $derived(sum(days.map((d) => d.costAhead + d.costOpened + d.costSorting)));
</script>

{#snippet legend(series: Series[])}
  <p class="legend">
    {#each series as s (s.name)}
      <span><i style:background={s.color}></i>{s.name}</span>
    {/each}
  </p>
{/snippet}

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="veil" onclick={() => (app.overlay = null)}>
  <div class="panel" role="dialog" tabindex="-1" aria-label="Dashboard" onclick={(e) => e.stopPropagation()}>
    <header>
      <h2>Dashboard</h2>
      <div class="ranges" role="group" aria-label="Period">
        {#each RANGES as r (r)}
          <button class={{ on: range === r }} aria-pressed={range === r} onclick={() => (range = r)}>{r} days</button>
        {/each}
      </div>
      <span class="spacer"></span>
      <button class="btn" onclick={() => (app.overlay = null)}>Done</button>
    </header>
    <p class="help">
      What the record of your reading shows, by your own days. It is kept on this machine and sent nowhere.
    </p>

    {#if stats}
      <div class="grid">
        <section>
          <h3>Reading</h3>
          <p class="say num">
            {#if readSeconds < 1}
              Nothing read in these {range} days.
            {:else}
              {duration(readSeconds)} in {plural(sum(days.map((d) => d.threads)), 'thread')}, on {readDays} of {range} days.
            {/if}
          </p>
          {@render legend(READING)}
          <Columns series={READING} columns={reading} format={minutes} />
        </section>

        <section>
          <h3>Editions</h3>
          <p class="say num">
            {#if editions.length === 0}
              No edition was made in these {range} days.
            {:else}
              {finished} of {plural(editions.length, 'edition')} finished; {count(editionDone)} of
              {plural(editionStories, 'story', 'stories')} read or skipped.
            {/if}
          </p>
          {@render legend(EDITIONS)}
          <Columns series={EDITIONS} columns={editions} format={count} whole />
        </section>

        <section>
          <h3>Front page</h3>
          <p class="say num">
            {#if visitCount === 0}
              Not looked at in these {range} days.
            {:else}
              {plural(visitCount, 'visit')}, {duration(visitSeconds)}, {plural(refreshes, 'refresh', 'refreshes')};
              {visitEmpty} of {visitCount} ended with nothing opened.
            {/if}
          </p>
          {@render legend(VISITS)}
          <Columns series={VISITS} columns={visits} format={count} whole />
        </section>

        <section>
          <h3>Cost</h3>
          <p class="say num">
            {#if costTotal === 0}
              Nothing spent in these {range} days.
            {:else}
              {cents(costTotal)} in {range} days, {cents(costTotal / range)} a day.
              {#if stats.aheadMade > 0}
                {stats.aheadOpened} of {plural(stats.aheadMade, 'digest')} made ahead {stats.aheadOpened === 1 ? 'has' : 'have'} been opened.
              {/if}
            {/if}
          </p>
          {@render legend(COST)}
          <Columns series={COST} columns={cost} format={cents} />
        </section>

        <section class="wide">
          <h3>Sections</h3>
          {#if sections.length === 0}
            <p class="say">No edition was made in these {range} days.</p>
          {:else}
            <p class="say num">The stories of these editions by section, and how many of each you read.</p>
            {@render legend(EDITIONS)}
            <ul class="bars">
              {#each sections as s (s.label)}
                <li title="{sectionName(s.label)}: {s.read} read, {s.skipped} skipped, {s.stories - s.read - s.skipped} left">
                  <span class="name">{sectionName(s.label)}</span>
                  <span class="track">
                    <span class="fill" style:width="{(s.stories / widest) * 100}%">
                      {#if s.read > 0}<i style:flex={s.read} style:background="var(--s1)"></i>{/if}
                      {#if s.skipped > 0}<i style:flex={s.skipped} style:background="var(--s2)"></i>{/if}
                      {#if s.stories - s.read - s.skipped > 0}
                        <i style:flex={s.stories - s.read - s.skipped} style:background="var(--s0)"></i>
                      {/if}
                    </span>
                  </span>
                  <span class="n num">{s.read} of {s.stories} read</span>
                </li>
              {/each}
            </ul>
          {/if}
        </section>
      </div>

      <p class="more">
        <button class="link" aria-expanded={numbers} onclick={() => (numbers = !numbers)}>
          {numbers ? 'Hide the numbers' : 'Show the numbers'}
        </button>
      </p>
      {#if numbers}
        <table class="num">
          <thead>
            <tr>
              <th>Day</th>
              <th>Digest</th>
              <th>Comments</th>
              <th>Article</th>
              <th>Threads</th>
              <th>Front page visits</th>
              <th>Nothing opened</th>
              <th>Made ahead</th>
              <th>On opening</th>
              <th>Sorting</th>
            </tr>
          </thead>
          <tbody>
            {#each dates as d, i (i)}
              {const day = $derived(days[i])}
              {#if day}
                <tr>
                  <th>{short(d)}</th>
                  <td>{minutes(day.reading.digest / 60)}</td>
                  <td>{minutes(day.reading.original / 60)}</td>
                  <td>{minutes(day.reading.article / 60)}</td>
                  <td>{day.threads}</td>
                  <td>{day.visits}</td>
                  <td>{day.visitsEmpty}</td>
                  <td>{cents(day.costAhead)}</td>
                  <td>{cents(day.costOpened)}</td>
                  <td>{cents(day.costSorting)}</td>
                </tr>
              {/if}
            {/each}
          </tbody>
        </table>
        {#if stats.editions.length > 0}
          <table class="num">
            <thead>
              <tr><th>Edition</th><th>Stories</th><th>Read</th><th>Skipped</th><th>Left</th></tr>
            </thead>
            <tbody>
              {#each stats.editions as e (e.id)}
                <tr>
                  <th>{editionName(e.day)}</th>
                  <td>{e.stories}</td>
                  <td>{e.read}</td>
                  <td>{e.skipped}</td>
                  <td>{e.stories - e.read - e.skipped}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        {/if}
      {/if}
    {/if}
  </div>
</div>

<style>
  .veil {
    position: fixed;
    inset: 0;
    z-index: 10;
    background: color-mix(in srgb, var(--ink) 28%, transparent);
    display: flex;
    justify-content: center;
    align-items: flex-start;
    padding-top: 6vh;
  }
  .panel {
    width: min(960px, 94vw);
    max-height: 88vh;
    overflow-y: auto;
    background: var(--surface);
    border: 1px solid var(--rule);
    border-radius: 10px;
    box-shadow: 0 24px 60px -20px rgb(0 0 0 / 0.45);
    padding: 20px 28px 26px;
  }
  header {
    display: flex;
    align-items: center;
    gap: 18px;
  }
  h2 {
    margin: 0;
    font: 400 26px/1.2 var(--read);
  }
  .spacer {
    flex: 1;
  }
  .ranges {
    display: flex;
    padding: 2px;
    border-radius: 6px;
    background: var(--sunk);
  }
  .ranges button {
    padding: 3px 10px;
    border-radius: 4px;
    color: var(--muted);
    font-size: 12.5px;
    font-weight: 500;
  }
  .ranges .on {
    background: var(--surface);
    color: var(--ink);
    box-shadow: 0 0 0 1px var(--rule);
  }
  .help {
    margin: 6px 0 0;
    font-size: 13px;
    color: var(--muted);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0 36px;
  }
  section {
    margin-top: 20px;
    padding-top: 14px;
    border-top: 1px solid var(--rule);
  }
  .wide {
    grid-column: 1 / -1;
  }
  h3 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
  }
  .say {
    margin: 3px 0 0;
    min-height: 2.9em;
    font-size: 13px;
    color: var(--muted);
  }
  .wide .say {
    min-height: 0;
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 14px;
    margin: 4px 0 10px;
    font-size: 12px;
    color: var(--muted);
  }
  .legend i,
  .bars i {
    display: block;
  }
  .legend span {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .legend i {
    width: 9px;
    height: 9px;
    border-radius: 2px;
  }
  .bars {
    margin: 4px 0 0;
    padding: 0;
    list-style: none;
  }
  .bars li {
    display: grid;
    grid-template-columns: 210px minmax(0, 1fr) 96px;
    align-items: center;
    gap: 12px;
    height: 22px;
    font-size: 12.5px;
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .fill {
    display: flex;
    gap: 2px;
    height: 8px;
  }
  .fill i {
    min-width: 2px;
    border-radius: 2px;
  }
  .n {
    color: var(--muted);
    text-align: right;
  }
  .more {
    margin: 18px 0 0;
    font-size: 13px;
  }
  table {
    width: 100%;
    margin-top: 12px;
    border-collapse: collapse;
    font-size: 12px;
    user-select: text;
  }
  th,
  td {
    padding: 4px 8px 4px 0;
    border-bottom: 1px solid var(--rule);
    text-align: right;
    font-weight: 400;
    white-space: nowrap;
  }
  th:first-child {
    text-align: left;
  }
  thead th {
    color: var(--muted);
    white-space: normal;
    vertical-align: bottom;
  }
</style>
