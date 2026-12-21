<script lang="ts">
  import {
    EDITION_FLOOR,
    EDITION_LAG,
    EDITION_LATE,
    EDITION_REACH,
    sectionParts,
    type Story,
  } from '@shared/types';
  import { age, domain, plural, slotDate, slotName, timeOfDay, type Slot } from '../lib/format';
  import { app } from '../lib/state.svelte';

  let list: HTMLElement | undefined = $state();

  // Keep the story under the cursor in view as j and k move it.
  $effect(() => {
    const id = app.cursor;
    if (id === null || !list) return;
    list.querySelector(`[data-id="${id}"]`)?.scrollIntoView({ block: 'nearest' });
  });

  const done = (s: Story): boolean => s.opened !== null || s.skipped;

  /** The edition's topics with their stories as they are now. */
  const groups = $derived.by(() => {
    const byId = new Map(app.stories.map((s) => [s.id, s]));
    return (app.edition?.topics ?? []).map((topic) => {
      const stories = topic.stories.flatMap((id) => byId.get(id) ?? []);
      return { label: topic.label, stories };
    });
  });
  // "AI / Models" and "AI / Tools" are drawn under one heading, "AI".
  const headings = $derived.by(() => {
    const out: { main: string; parts: { sub: string | null; label: string; stories: Story[] }[] }[] = [];
    for (const group of groups) {
      const { main, sub } = sectionParts(group.label);
      const part = { sub, label: group.label, stories: group.stories };
      const last = out.at(-1);
      if (last && last.main === main && sub !== null) last.parts.push(part);
      else out.push({ main, parts: [part] });
    }
    return out;
  });
  const total = $derived(groups.reduce((n, g) => n + g.stories.length, 0));
  const finished = $derived(groups.reduce((n, g) => n + g.stories.filter(done).length, 0));

  // The delivery in the reader's own time zone: "This morning", "Yesterday evening", "Friday morning".
  const latest = $derived(app.slotAgo === 0);
  const name = $derived(slotName(app.slot, app.clock));
  const whose = $derived(`${/^(This|Yesterday)/.test(name) ? name.toLowerCase() : name}'s`);
  const when = (slot: Slot): string =>
    `${timeOfDay(slot.at)}${slot.date.getDate() === new Date(app.clock).getDate() ? '' : ' tomorrow'}`;
  const nextAt = $derived(when(app.comingSlots[0]));

  /**
   * Where a story on the front page stands: in an edition already, in line for one to come,
   * or too small so far. Shown so that the front page holds nothing that will be missed.
   */
  function fate(story: Story): { kind: 'held' | 'coming' | 'small'; text: string } {
    const due = app.liveIn[story.id];
    if (due !== undefined) {
      const slot = app.dueSlots.find((s) => s.at <= due);
      if (!slot) return { kind: 'held', text: 'In an earlier edition' };
      const name = slotName(slot, app.clock);
      return { kind: 'held', text: `In ${/^(This|Yesterday)/.test(name) ? name.toLowerCase() : name}'s edition` };
    }
    if (story.points < EDITION_FLOOR) return { kind: 'small', text: `Under ${EDITION_FLOOR} points so far` };
    const enough = app.settings.autoDistilMin;
    if (story.comments < enough) return { kind: 'small', text: `Under ${enough} comments so far` };
    const next = app.comingSlots[0];
    // Posted before the next edition's own hours: it is carried only once it has risen.
    if (story.created < app.dueSlots[0].at - EDITION_LAG) {
      if (story.created < next.at - EDITION_LAG - EDITION_REACH) return { kind: 'small', text: 'Posted too long ago for an edition' };
      if (story.points < EDITION_LATE) return { kind: 'small', text: `Passed over; returns at ${EDITION_LATE} points` };
      return { kind: 'coming', text: `In line for ${when(next)}` };
    }
    const slot = app.comingSlots.find((s) => story.created < s.at - EDITION_LAG) ?? next;
    return { kind: 'coming', text: `In line for ${when(slot)}` };
  }
  const standing = $derived.by(() => {
    const count = { held: 0, coming: 0, small: 0 };
    for (const story of app.stories.slice(0, app.liveShown)) count[fate(story).kind] += 1;
    return count;
  });

  const live = $derived(app.mode === 'live');

  // Distilling ahead, as far as it concerns the stories listed.
  const making = $derived(new Set(app.ahead.running));
  const aheadLeft = $derived.by(() => {
    const left = new Set([...app.ahead.running, ...app.ahead.waiting]);
    return app.stories.filter((s) => s.digest === 'none' && left.has(s.id)).length;
  });
  const aheadReady = $derived(app.stories.filter((s) => s.digest !== 'none').length);
  const fetchedAgo = $derived.by(() => {
    if (app.liveFetched === null) return '';
    const ago = age(app.liveFetched);
    return ago === 'now' ? 'just now' : `${ago} ago`;
  });

  // How far down the front page the reader looks is part of what a visit records.
  let measuring = false;
  function measure(): void {
    if (!live || !list || measuring) return;
    measuring = true;
    requestAnimationFrame(() => {
      measuring = false;
      if (!list) return;
      const bottom = list.scrollTop + list.clientHeight;
      let deepest = 0;
      for (const row of list.querySelectorAll<HTMLElement>('.row[data-rank]')) {
        if (row.offsetTop + row.offsetHeight / 2 > bottom) break;
        deepest = Number(row.dataset.rank);
      }
      app.sawRank(deepest);
    });
  }
  $effect(() => {
    // Measure once the rows are drawn, and again when more are shown.
    if (live && app.stories.length > 0 && app.liveShown > 0) measure();
  });
</script>

{#snippet row(story: Story, rank: number | null)}
  {const fresh = $derived(story.seen !== null ? story.comments - story.seen : 0)}
  <button
    class={['row', { cursor: app.cursorShown && app.cursor === story.id, open: app.openId === story.id, read: done(story), skipped: story.skipped && story.opened === null, ranked: rank !== null }]}
    data-id={story.id}
    data-rank={rank}
    onclick={() => {
      app.cursorShown = false;
      app.cursor = story.id;
      void app.open(story.id);
    }}
  >
    {#if rank !== null}<span class="rank num">{rank}</span>{/if}
    <span class="main">
      <span class="title">{story.title}</span>
      <span class="meta num">
        {#if domain(story.url)}<span class="site">{domain(story.url)}</span>{/if}
        {#if rank !== null}
          <!-- Only the front page shows what moves: points, new comments, age. -->
          <span>{story.points} pts</span>
          <span>
            {story.comments} comments{#if fresh > 0}<span class="fresh">, {fresh} new</span>{/if}
          </span>
          <span>{age(story.created)}</span>
          <span class={['fate', fate(story).kind]}>{fate(story).text}</span>
        {:else}
          <span>{plural(story.comments, 'comment')}</span>
          {#if app.edition && story.created < app.slotOpens}
            <span title="Posted before this edition's hours and not carried by an earlier one">
              From {new Date(story.created * 1000).toLocaleDateString(undefined, { weekday: 'long' })}
            </span>
          {/if}
        {/if}
        {#if story.digest === 'none' && making.has(story.id)}
          <span class="making">Distilling</span>
        {/if}
        {#if story.digest !== 'none'}
          <span
            class={['distilled', { stale: story.digest === 'stale' }]}
            title={story.digest === 'stale' ? 'Distilled, and grown since' : 'Distilled'}
          >
            <svg width="13" height="10" viewBox="0 0 13 10" aria-hidden="true">
              <path class="rest" d="M1 1.5h8M1 8.5h6" />
              <path d="M1 5h11" />
            </svg>
          </span>
        {/if}
        {#if story.starred}<span class="star" title="Starred">★</span>{/if}
        {#if story.skipped && story.opened === null}<span>Skipped</span>{/if}
      </span>
    </span>
  </button>
{/snippet}

<nav class="pane" aria-label="Stories">
  <div class="bar">
    <span class="spacer"></span>
    <button class="tool" title="Search (/)" onclick={() => (app.overlay = 'search')}>Search</button>
    <button class="tool" title="What the record shows (D)" onclick={() => (app.overlay = 'dashboard')}>Dashboard</button>
    <button class="tool" title="Settings (,)" onclick={() => (app.overlay = 'settings')}>
      Settings
    </button>
  </div>

  <!-- Where the reader is: both places are named, and the one shown is marked. -->
  <div class="places">
    <button class="place" aria-current={live ? undefined : 'page'} title="The editions (L)" onclick={() => app.leaveLive()}>
      Editions
    </button>
    <button
      class="place"
      aria-current={live ? 'page' : undefined}
      title="The front page as it is now (L)"
      onclick={() => void app.enterLive()}
    >
      Front page
    </button>
  </div>

  {#if live}
    <div class="rows" bind:this={list} onscroll={measure}>
      <header class="edition">
        <div class="day">
          <h1 class="when">Front page</h1>
          <button class="btn" title="Refresh (Shift R)" onclick={() => app.refreshLive()}>
            {app.liveLoading ? 'Refreshing' : 'Refresh'}
          </button>
        </div>
        <p class="date">
          As it is now{fetchedAgo ? `, fetched ${fetchedAgo}` : ''}. Visits here are counted; the dashboard shows the tally.
        </p>
        {#if app.stories.length > 0}
          <p class="standing num">
            Of these {Math.min(app.liveShown, app.stories.length)}: {standing.held} already in an edition,
            {standing.coming} in line for one, {standing.small} not in line. A story that reaches
            {EDITION_LATE} points and {app.settings.autoDistilMin} comments is always carried by an edition.
          </p>
        {/if}
      </header>
      {#if app.liveError}<p class="bad pad">{app.liveError}</p>{/if}
      {#each app.stories.slice(0, app.liveShown) as story, i (story.id)}
        {@render row(story, i + 1)}
      {/each}
      <footer class="next">
        {#if app.stories.length > 0}
          <button class="btn" onclick={() => void app.moreLive()}>More</button>
        {/if}
        <button class="link" onclick={() => app.leaveLive()}>Back to the edition</button>
      </footer>
    </div>
  {:else}
    <div class="rows" bind:this={list}>
      <header class="edition">
        <div class="day">
          <h1 class="when">{name}</h1>
          <button
            class="step"
            disabled={!app.canOlder}
            title={app.canOlder ? 'The edition before ([)' : 'Editions go back one week'}
            aria-label="The edition before"
            onclick={() => app.stepSlot(-1)}
          >
            <svg width="8" height="14" viewBox="0 0 8 14" aria-hidden="true"><path d="M7 1L1 7l6 6" /></svg>
          </button>
          <button
            class="step"
            disabled={!app.canNewer}
            title={app.canNewer ? 'The edition after (])' : 'This is the latest edition'}
            aria-label="The edition after"
            onclick={() => app.stepSlot(1)}
          >
            <svg width="8" height="14" viewBox="0 0 8 14" aria-hidden="true"><path d="M1 1l6 6-6 6" /></svg>
          </button>
        </div>
        <p class="date">{slotDate(app.slot)}</p>
        {#if app.edition}
          <p class="progress num">
            {#if finished === total}
              All {total} stories read or skipped
            {:else}
              {finished} of {plural(total, 'story', 'stories')} read or skipped
            {/if}
          </p>
          <div class="meter" aria-hidden="true"><span style:width="{total ? (finished / total) * 100 : 0}%"></span></div>
          {#if aheadLeft > 0}
            <p class="ahead num">
              Distilling ahead: {aheadReady} of {aheadReady + aheadLeft} digests ready. Each takes a minute or two.
            </p>
          {:else if app.ahead.note}
            <p class="ahead">{app.ahead.note}</p>
          {/if}
        {/if}
      </header>

      {#each headings as heading (heading.parts[0].label)}
        <section>
          <h2>{heading.main}</h2>
          {#each heading.parts as part (part.label)}
            <div class="part">
              {#if part.sub}<h3>{part.sub}</h3>{/if}
              {#each part.stories as story (story.id)}
                {@render row(story, null)}
              {/each}
            </div>
          {/each}
        </section>
      {/each}

      <footer class={['next', { bare: !app.edition }]}>
        {#if app.edition}
          {#if finished === total}<p class="lead">You have been through {whose} edition.</p>{/if}
          {#if latest}
            <p>The next edition is at {nextAt}.</p>
          {:else}
            <button class="link" onclick={() => void app.showSlot(0)}>Back to the latest edition</button>
          {/if}
        {:else if app.editionMaking}
          <p class="lead">Putting together {whose} edition.</p>
          <p>Fetching the stories and grouping them by subject. This takes about twenty seconds.</p>
        {:else}
          {#if latest}
            <p class="lead">{name}'s stories, grouped by subject.</p>
            <p>An edition is made once and does not change, so it has an end. The next is at {nextAt}.</p>
          {:else}
            <p class="lead">No edition was made for {name}.</p>
            <p>One can be made now from the stories posted in those hours.</p>
          {/if}
          {#if app.editionError}<p class="bad">{app.editionError}</p>{/if}
          {#if !app.keyPresent}
            <p>Grouping stories into topics needs a DeepSeek API key.</p>
            <button class="btn primary" onclick={() => (app.overlay = 'settings')}>Add a key in Settings</button>
          {:else}
            <button class="btn primary" onclick={() => app.makeEdition()}>
              {app.editionError ? 'Try again' : `Make ${whose} edition`}
            </button>
          {/if}
        {/if}
      </footer>
    </div>
  {/if}
</nav>

<style>
  .pane {
    display: flex;
    flex-direction: column;
    min-height: 0;
    border-right: 1px solid var(--rule);
    background: var(--paper);
  }
  .bar {
    height: var(--bar);
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 0 8px 0 80px;
    -webkit-app-region: drag;
  }
  .spacer {
    flex: 1;
  }
  .tool {
    -webkit-app-region: no-drag;
    padding: 4px 6px;
    border-radius: 5px;
    white-space: nowrap;
    color: var(--muted);
    font-size: 12.5px;
    font-weight: 500;
  }
  .tool:hover {
    background: var(--sunk);
    color: var(--ink);
  }
  .places {
    display: flex;
    gap: 18px;
    padding: 0 18px;
    border-top: 1px solid var(--rule);
  }
  .place {
    padding: 8px 0 6px;
    border-bottom: 2px solid transparent;
    color: var(--muted);
    font-size: 13px;
    font-weight: 600;
  }
  .place:hover {
    color: var(--ink);
  }
  .place[aria-current] {
    color: var(--ink);
    border-bottom-color: var(--accent);
  }
  .rows {
    padding: 0 0 24px;
    overflow-y: auto;
    flex: 1;
    min-height: 0;
    border-top: 1px solid var(--rule);
  }
  .ahead {
    margin: 10px 0 0;
    font-size: 12.5px;
    color: var(--muted);
  }
  .making {
    color: var(--accent);
    animation: making 1.6s ease-in-out infinite;
  }
  @keyframes making {
    50% {
      opacity: 0.45;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .making {
      animation: none;
    }
  }
  .row {
    display: block;
    width: 100%;
    text-align: left;
    padding: 9px 14px 9px 15px;
    border-left: 3px solid transparent;
  }
  .row.ranked {
    display: grid;
    grid-template-columns: 34px 1fr;
    padding-left: 0;
  }
  .rank {
    text-align: right;
    padding-right: 10px;
    color: var(--faint);
    font-size: 12px;
    line-height: 20px;
  }
  .fate {
    flex-basis: 100%;
  }
  .fate.held {
    color: var(--faint);
  }
  .fate.coming {
    color: var(--ink);
  }
  .standing {
    margin: 10px 0 0;
    font-size: 12.5px;
    color: var(--ink);
  }
  .pad {
    margin: 0;
    padding: 4px 18px 10px;
    font-size: 13px;
  }
  .row:hover {
    background: color-mix(in srgb, var(--sunk) 55%, transparent);
  }
  /* The keyboard's place: an outline. The bar and the fill belong to the story that is open. */
  .row.cursor {
    box-shadow: inset 0 0 0 1px var(--faint);
  }
  .row.open {
    border-left-color: var(--accent);
    background: var(--surface);
    box-shadow: inset 0 0 0 1px var(--rule);
  }
  .main {
    display: block;
    min-width: 0;
  }
  .title {
    display: block;
    font-size: 14.5px;
    font-weight: 600;
    line-height: 1.3;
    text-wrap: pretty;
  }
  .row.read .title {
    font-weight: 400;
    color: var(--muted);
  }
  .row.skipped .title {
    text-decoration: line-through;
    text-decoration-color: var(--faint);
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    column-gap: 12px;
    margin-top: 3px;
    font-size: 12px;
    color: var(--muted);
  }
  .site {
    max-width: 150px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .fresh {
    color: var(--accent);
    font-weight: 600;
  }
  .distilled svg {
    display: block;
    fill: none;
    stroke: var(--ink);
    stroke-width: 1.4;
    stroke-linecap: round;
  }
  .distilled .rest,
  .distilled.stale svg {
    stroke: var(--faint);
  }
  .star {
    color: var(--k-prediction);
  }
  .edition {
    padding: 14px 18px 12px;
  }
  .day {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .when {
    flex: 1;
    margin: 0;
    font: 26px/1.15 var(--read);
    font-weight: 400;
  }
  .step {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: 5px;
    color: var(--ink);
  }
  .step svg {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .step:hover:not(:disabled) {
    background: var(--sunk);
  }
  .step:disabled {
    color: var(--faint);
    opacity: 0.5;
  }
  .date {
    margin: 2px 0 0;
    font-size: 13px;
    color: var(--muted);
  }
  .progress {
    margin: 10px 0 6px;
    font-size: 12.5px;
    color: var(--muted);
  }
  .meter {
    height: 3px;
    background: var(--rule);
  }
  .meter span {
    display: block;
    height: 100%;
    background: var(--ink);
    transition: width 0.25s;
  }
  section {
    margin-top: 6px;
  }
  h2 {
    position: sticky;
    top: 0;
    z-index: 1;
    margin: 0;
    padding: 10px 14px 6px 18px;
    border-top: 2px solid var(--ink);
    background: var(--paper);
    font-size: 15px;
    font-weight: 600;
    line-height: 1.25;
    height: 37px;
    box-sizing: border-box;
  }
  /* The part of a heading: "Models" under "AI". It stays in view under the heading. */
  h3 {
    position: sticky;
    top: 37px;
    z-index: 1;
    margin: 0;
    padding: 6px 14px 3px 18px;
    background: var(--paper);
    font-size: 12.5px;
    font-weight: 600;
    line-height: 1.25;
    color: var(--muted);
  }
  .part + .part h3 {
    border-top: 1px solid var(--rule);
    margin-top: 4px;
    padding-top: 8px;
  }
  .next {
    margin-top: 14px;
    padding: 16px 18px 8px;
    border-top: 1px solid var(--rule);
    font-size: 13px;
    color: var(--muted);
  }
  .next p {
    margin: 0 0 10px;
  }
  .next .btn + .link {
    margin-left: 12px;
  }
  .next.bare {
    margin-top: 0;
    padding-top: 22px;
  }
  .next .lead {
    font: 21px/1.25 var(--read);
    color: var(--ink);
    text-wrap: balance;
  }
  .bad {
    color: var(--disputed);
  }
</style>
