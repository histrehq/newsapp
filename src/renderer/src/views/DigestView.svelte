<script lang="ts">
  import { tick } from 'svelte';
  import type { Estimate, Finding, Group, Pointer } from '@shared/types';
  import { BASIS_LABEL, age, domain, money, plural, tokens } from '../lib/format';
  import { api, app } from '../lib/state.svelte';
  import Tally from './Tally.svelte';

  let scroller: HTMLElement | undefined = $state();
  let estimate = $state<Estimate | null>(null);
  let elapsed = $state(0);

  const digest = $derived(app.digest);
  const story = $derived(app.thread?.story ?? null);
  const flagged = $derived(new Set(digest?.flagged ?? []));
  const findings = $derived((digest?.findings ?? []).filter((f) => !flagged.has(f.id)));
  const deeper = $derived((digest?.deeper ?? []).filter((d) => !flagged.has(d.id)));
  const usualComments = $derived(new Set((digest?.usual ?? []).flatMap((g) => g.comments)).size);
  const grown = $derived(digest && story ? story.comments - digest.snapshotComments : 0);

  const FINDING = 'Finding';
  const POINTER = 'Go deeper';

  function select(item: Finding | Pointer, heading: string): void {
    if (app.selectedStatement === item.id && app.sources) app.closeSources();
    else app.selectStatement(item, heading);
  }

  function showGroup(group: Group): void {
    if (app.sources?.heading === group.label) app.closeSources();
    else app.showGroup(group.label, group.comments);
  }

  // Arriving with a finding chosen elsewhere (a label in the thread): open its sources and
  // bring it into view.
  $effect(() => {
    const id = app.selectedStatement;
    if (!id || !digest) return;
    if (!app.sources) {
      const finding = digest.findings.find((f) => f.id === id);
      const pointer = digest.deeper.find((d) => d.id === id);
      if (finding) app.selectStatement(finding, FINDING);
      else if (pointer) app.selectStatement(pointer, POINTER);
    }
    void tick().then(() => {
      scroller?.querySelector(`[data-statement="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
    });
  });

  // Before the first run, say what distilling this thread will send and cost.
  $effect(() => {
    const id = app.openId;
    const count = app.thread?.comments.length ?? 0;
    estimate = null;
    if (id === null || digest || count === 0) return;
    void api.call('digest.estimate', id).then((e) => {
      if (app.openId === id) estimate = e;
    });
  });

  $effect(() => {
    const running = app.distilling;
    if (!running) return;
    elapsed = Math.floor((Date.now() - running.since) / 1000);
    const timer = setInterval(() => {
      elapsed = Math.floor((Date.now() - running.since) / 1000);
    }, 1000);
    return () => clearInterval(timer);
  });

  const PHASE = { sending: 'Sending the thread', thinking: 'The model is reading', writing: 'Writing the digest' };
</script>

<div class="scroll" bind:this={scroller}>
  {#if digest}
    <article class="digest">
      <p class="gist selectable">{digest.gist}</p>
      <p class="coverage num">
        From {plural(digest.snapshotComments, 'comment')} by {plural(digest.people, 'person', 'people')}.
      </p>

      {#if app.distilling}
        <p class="status">{PHASE[app.distilling.phase]}, {elapsed} s. The digest below is the previous one.</p>
      {:else if grown > 0}
        <p class="status">
          {plural(grown, 'comment')} arrived after this digest was made.
          <button class="link" onclick={() => app.distil()}>Distil again</button>
        </p>
      {/if}
      {#if app.digestError}<p class="status bad">{app.digestError}</p>{/if}

      <section class="findings">
        <h3>Findings</h3>
        {#if findings.length === 0}
          <p class="nothing">Nothing in this thread goes beyond the article.</p>
        {/if}
        <ol>
          {#each findings as f (f.id)}
            <li class={['finding', { selected: app.selectedStatement === f.id }]} data-statement={f.id}>
              <button class="pick" onclick={() => select(f, FINDING)} aria-pressed={app.selectedStatement === f.id}>
                <span class="margin">
                  <span class="basis b-{f.basis}">{BASIS_LABEL[f.basis]}</span>
                  {#if f.people > 1}
                    <span class="count num" title="{plural(f.people, 'person', 'people')} in {plural(f.comments.length, 'comment')} say this">
                      <Tally n={f.people} />
                      <span class="n">{f.people}</span>
                    </span>
                  {/if}
                </span>
                <span class="text">
                  {#if f.corrects}<span class="corrects">Corrects the article</span>{/if}
                  <span class="words selectable">{f.text}</span>
                  {#if f.dispute}
                    <span class="dispute selectable"><strong>Disputed.</strong> {f.dispute}</span>
                  {/if}
                </span>
              </button>
            </li>
          {/each}
        </ol>
      </section>

      {#if deeper.length > 0}
        <section class="deeper">
          <h3>Go deeper</h3>
          <ul>
            {#each deeper as d (d.id)}
              <li class={['pointer', { selected: app.selectedStatement === d.id }]} data-statement={d.id}>
                <button class="pick" onclick={() => select(d, POINTER)} aria-pressed={app.selectedStatement === d.id}>
                  <span class="margin"></span>
                  <span class="text"><span class="words selectable">{d.text}</span></span>
                </button>
                {#if d.links.length > 0}
                  <p class="links">
                    {#each d.links as url (url)}
                      <a href={url} title={url}>{domain(url) || url}</a>
                    {/each}
                  </p>
                {/if}
              </li>
            {/each}
          </ul>
        </section>
      {/if}

      {#if digest.usual.length > 0}
        <section class="usual">
          <h3>
            The usual arguments
            <span class="aside num">{plural(usualComments, 'comment')}, nothing you could not have predicted</span>
          </h3>
          <ul>
            {#each digest.usual as g (g.id)}
              <li class={{ selected: app.sources?.heading === g.label }}>
                <button class="pick" onclick={() => showGroup(g)}>
                  <span class="margin num">{plural(g.comments.length, 'comment')}</span>
                  <span class="text">
                    <span class="label">{g.label}</span>
                    {#if g.line}<span class="line selectable">{g.line}</span>{/if}
                  </span>
                </button>
              </li>
            {/each}
          </ul>
        </section>
      {/if}

      {#if digest.rest.length > 0 || digest.noContent.length > 0 || digest.notSummarised.length > 0}
        <section class="rest">
          <h3>Also in the thread</h3>
          <ul>
            {#each digest.rest as g (g.id)}
              <li>
                <button class={{ on: app.sources?.heading === g.label }} onclick={() => showGroup(g)}>
                  {g.label} <span class="num">{g.comments.length}</span>
                </button>
              </li>
            {/each}
            {#if digest.noContent.length > 0}
              <li>
                <button class="quiet" onclick={() => app.showGroup('Comments with nothing to record', digest.noContent)}>
                  Nothing to record <span class="num">{digest.noContent.length}</span>
                </button>
              </li>
            {/if}
            {#if digest.notSummarised.length > 0}
              <li>
                <button class="quiet" onclick={() => app.showGroup('Comments the digest does not cover', digest.notSummarised)}>
                  Not covered <span class="num">{digest.notSummarised.length}</span>
                </button>
              </li>
            {/if}
          </ul>
        </section>
      {/if}

      <footer class="num">
        <span>
          Made {age(digest.created)} ago by {digest.model}, {tokens(digest.tokensIn + digest.tokensOut)} tokens,
          {money(digest.cost)}.
        </span>
        {#if flagged.size > 0}
          <span>
            {plural(flagged.size, 'item')} hidden as wrong.
            <button class="link" onclick={() => [...flagged].forEach((id) => void app.flag(id, false))}>Show again</button>
          </span>
        {/if}
        <button class="link" disabled={app.distilling !== null} onclick={() => app.distil()}>Distil again</button>
      </footer>
    </article>
  {:else}
    <div class="start">
      {#if app.distilling}
        <p class="lead">{PHASE[app.distilling.phase]}.</p>
        <p class="sub num">
          {elapsed} s so far{#if app.distilling.phase === 'writing'}, {tokens(Math.round(app.distilling.chars / 4))} tokens written{/if}.
          A long thread can take a minute or more.
        </p>
        <div class="bar" aria-hidden="true"></div>
      {:else if !app.keyPresent}
        <p class="lead">Read what this thread knows, without the arguments you have read before.</p>
        <p class="sub">
          Distilling needs a DeepSeek API key. It stays in your Mac's keychain and is used only to send
          the thread's public text to DeepSeek.
        </p>
        <button class="btn primary" onclick={() => (app.overlay = 'settings')}>Add a key in Settings</button>
      {:else if !app.digestError && (story?.comments ?? 0) < app.settings.autoDistilMin}
        <p class="lead">{plural(story?.comments ?? 0, 'comment')}: quicker to read than to distil.</p>
        <p class="sub">
          Threads are distilled from {app.settings.autoDistilMin} comments; a digest of fewer mostly repeats
          them. You can change this in
          <button class="link" onclick={() => (app.overlay = 'settings')}>Settings</button>.
        </p>
        <button class="btn primary" onclick={() => app.setView('original')}>Read the comments</button>
        {#if (app.thread?.comments.length ?? 0) >= 3}
          <button class="link" onclick={() => app.distil()}>Distil anyway</button>
        {/if}
      {:else}
        <p class="lead">This thread is not distilled yet.</p>
        {#if app.digestError}<p class="sub bad">{app.digestError}</p>{/if}
        {#if estimate}
          <p class="sub num">
            {plural(estimate.comments, 'comment')}, about {tokens(estimate.tokens)} tokens to send, about
            {money(estimate.cost)}.
          </p>
        {/if}
        <button class="btn primary" disabled={(app.thread?.comments.length ?? 0) < 3} onclick={() => app.distil()}>
          Distil this thread
        </button>
        {#if (app.thread?.comments.length ?? 0) < 3}
          <p class="sub">There are too few comments to distil.</p>
        {/if}
      {/if}
    </div>
  {/if}
</div>

<style>
  .scroll {
    height: 100%;
    overflow-y: auto;
  }
  .digest {
    --margin: 132px;
    max-width: 880px;
    padding: 30px 40px 80px 28px;
  }
  .gist {
    margin: 0 0 12px calc(var(--margin) + 12px);
    max-width: 33em;
    font: 400 21px/1.38 var(--read);
    letter-spacing: -0.005em;
    text-wrap: pretty;
  }
  .coverage,
  .status {
    margin: 0 0 6px calc(var(--margin) + 12px);
    font-size: 13px;
    color: var(--muted);
  }
  .status {
    color: var(--ink);
  }
  .bad {
    color: var(--disputed);
  }

  section {
    margin-top: 40px;
  }
  h3 {
    margin: 0 0 6px calc(var(--margin) + 12px);
    padding-top: 12px;
    border-top: 1px solid var(--rule);
    font-size: 13px;
    font-weight: 600;
    color: var(--muted);
  }
  .findings {
    margin-top: 30px;
  }
  .findings h3 {
    border-top: 2px solid var(--ink);
    font-size: 19px;
    line-height: 1.25;
    color: var(--ink);
  }
  .aside {
    margin-left: 8px;
    font-weight: 400;
  }
  .nothing {
    margin: 10px 0 0 calc(var(--margin) + 12px);
    font: italic var(--read-size) / 1.5 var(--read);
    color: var(--muted);
  }
  ol,
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .pick {
    display: grid;
    grid-template-columns: var(--margin) minmax(0, 1fr);
    column-gap: 12px;
    width: 100%;
    text-align: left;
    padding: 6px 8px 7px 0;
    border-radius: 4px;
  }
  .pick:hover {
    background: var(--sunk);
  }
  .selected > .pick {
    background: var(--accent-soft);
  }
  .text {
    display: block;
    max-width: 64ch;
  }
  .words {
    font: var(--read-size) / 1.5 var(--read);
  }

  /* The margin: how each finding is backed, and how many people stand behind it. */
  .finding {
    margin-top: 10px;
  }
  .margin {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 3px;
    padding-top: 3px;
    font-size: 12px;
    color: var(--muted);
  }
  .basis {
    font-weight: 600;
    letter-spacing: 0.01em;
  }
  .basis::after {
    content: '';
    display: inline-block;
    width: 7px;
    height: 7px;
    margin-left: 6px;
    background: currentColor;
  }
  .b-first-hand {
    color: var(--k-experience);
  }
  .b-sourced {
    color: var(--k-question);
  }
  .b-asserted {
    color: var(--faint);
  }
  .count {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .n {
    font-weight: 600;
  }
  .corrects {
    display: block;
    margin-bottom: 1px;
    font-size: 12px;
    font-weight: 600;
    color: var(--k-prediction);
  }
  .dispute {
    display: block;
    margin-top: 4px;
    padding-left: 10px;
    border-left: 2px solid var(--disputed);
    font-size: 13.5px;
    line-height: 1.45;
    color: var(--muted);
  }
  .dispute strong {
    font-weight: 600;
    color: var(--disputed);
  }

  .pointer {
    margin-top: 4px;
  }
  .links {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 14px;
    margin: 0 0 4px calc(var(--margin) + 12px);
    font-size: 12.5px;
  }
  .links a {
    color: var(--accent);
  }

  /* The usual arguments are named and counted, and kept quiet. */
  .usual li {
    margin-top: 2px;
  }
  .usual .margin {
    padding-top: 2px;
    font-size: 12.5px;
  }
  .label {
    display: block;
    font-size: 14.5px;
    font-weight: 600;
    line-height: 1.35;
  }
  .line {
    display: block;
    font-size: 13.5px;
    line-height: 1.45;
    color: var(--muted);
  }

  .rest ul {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin: 10px 0 0 calc(var(--margin) + 12px);
    max-width: 64ch;
  }
  .rest button {
    padding: 3px 9px;
    border: 1px solid var(--rule);
    border-radius: 4px;
    font-size: 13px;
  }
  .rest button:hover,
  .rest button.on {
    background: var(--sunk);
  }
  .rest .num {
    margin-left: 4px;
    color: var(--muted);
  }
  .rest .quiet {
    border-style: dashed;
    color: var(--muted);
  }

  footer {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 18px;
    margin: 56px 0 0 calc(var(--margin) + 12px);
    padding-top: 12px;
    border-top: 1px solid var(--rule);
    font-size: 12.5px;
    color: var(--muted);
  }

  .start {
    padding: 12vh 40px 0 12%;
    max-width: 720px;
  }
  .lead {
    margin: 0 0 12px;
    font: 28px/1.2 var(--read);
    text-wrap: balance;
  }
  .sub {
    margin: 0 0 16px;
    max-width: 56ch;
    color: var(--muted);
  }
  .start .btn + .link {
    margin-left: 16px;
  }
  .bar {
    height: 2px;
    max-width: 320px;
    background: linear-gradient(90deg, var(--accent) 0 30%, var(--rule) 30% 100%);
    background-size: 200% 100%;
    animation: slide 1.6s linear infinite;
  }
  @keyframes slide {
    from {
      background-position: 100% 0;
    }
    to {
      background-position: -100% 0;
    }
  }
</style>
