<script lang="ts">
  import type { View } from '@shared/types';
  import { age, domain, plural } from '../lib/format';
  import { app } from '../lib/state.svelte';
  import ArticleView from './ArticleView.svelte';
  import DigestView from './DigestView.svelte';
  import OriginalView from './OriginalView.svelte';
  import SourcesPanel from './SourcesPanel.svelte';

  const VIEWS: { id: View; label: string; key: string }[] = [
    { id: 'digest', label: 'Digest', key: '1' },
    { id: 'original', label: 'Original', key: '2' },
    { id: 'article', label: 'Article', key: '3' },
  ];

  const KEYS: { keys: string[]; does: string }[] = [
    { keys: ['j', 'k'], does: 'Move through the list' },
    { keys: ['Enter'], does: 'Open the story' },
    { keys: ['x'], does: 'Skip the story, or bring it back' },
    { keys: ['u'], does: 'Mark the story unread' },
    { keys: ['[', ']'], does: 'The edition before, the edition after' },
    { keys: ['1', '2', '3'], does: 'Digest, original thread, article' },
    { keys: ['n', 'p'], does: 'Next and previous top-level comment' },
    { keys: ['s'], does: 'Star the story' },
    { keys: ['/'], does: 'Search what you have read' },
    { keys: [','], does: 'Settings' },
    { keys: ['l'], does: 'The front page as it is now, and back' },
    { keys: ['d'], does: 'Dashboard: what the record of your reading shows' },
  ];

  const story = $derived(app.openStory);

  // How far down a view is read is part of the record of a reading. Not the sources panel.
  function onScroll(e: Event): void {
    const el = e.target;
    if (!(el instanceof HTMLElement) || el.closest('aside') || el.scrollHeight <= el.clientHeight) return;
    app.sawScroll((el.scrollTop + el.clientHeight) / el.scrollHeight);
  }
</script>

<main class="pane">
  {#if app.openId === null}
    <div class="bar"></div>
    <div class="blank">
      <p class="lead">Choose a story to read its discussion.</p>
      <dl>
        {#each KEYS as row (row.does)}
          <dt>
            {#each row.keys as key (key)}<kbd>{key}</kbd>{/each}
          </dt>
          <dd>{row.does}</dd>
        {/each}
      </dl>
    </div>
  {:else}
    <header class="bar head">
      <div class="what">
        <h1 class="selectable">{story?.title ?? 'Loading'}</h1>
        {#if story}
          <p class="meta num">
            {#if story.url}<a href={story.url}>{domain(story.url)}</a>{/if}
            <span>{plural(story.points, 'point')}</span>
            <span>{plural(story.comments, 'comment')}</span>
            <span>{story.author}</span>
            <span>{age(story.created)} ago</span>
            {#if app.threadLoading}<span class="busy">Refreshing</span>{/if}
          </p>
        {/if}
      </div>
      <button
        class={['star', { on: story?.starred }]}
        title={story?.starred ? 'Remove the star (S)' : 'Star this story (S)'}
        aria-pressed={story?.starred ?? false}
        onclick={() => void app.toggleStar()}
      >
        {story?.starred ? '★' : '☆'}
      </button>
      <div class="views" role="tablist">
        {#each VIEWS as v (v.id)}
          <button class={{ on: app.view === v.id }}
            role="tab"
            aria-selected={app.view === v.id}
            title="{v.label} ({v.key})"
            onclick={() => app.setView(v.id)}
          >
            {v.label}
          </button>
        {/each}
      </div>
    </header>

    {#if app.threadError}
      <p class="notice">
        {app.threadError}
        {#if app.thread}Showing the copy saved {age(app.thread.fetched)} ago.{/if}
        <button class="link" onclick={() => app.refreshThread()}>Try again</button>
      </p>
    {/if}

    <div class={['body', { 'with-sources': app.sources !== null }]} onscrollcapture={onScroll}>
      <div class="view">
        {#if app.view === 'article'}
          <ArticleView />
        {:else if !app.thread}
          <p class="waiting">
            {app.threadError ? 'This thread is not in the cache.' : 'Fetching the thread.'}
          </p>
        {:else if app.view === 'digest'}
          <DigestView />
        {:else}
          <OriginalView />
        {/if}
      </div>
      {#if app.sources}
        <SourcesPanel />
      {/if}
    </div>
  {/if}
</main>

<style>
  .pane {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    background: var(--surface);
  }
  /* Everything written in this pane can be selected and copied; its controls cannot. */
  .pane {
    user-select: text;
    cursor: auto;
  }
  .pane :global(.btn),
  .pane :global(.star),
  .pane :global(.views button) {
    user-select: none;
    cursor: default;
  }
  .bar {
    min-height: var(--bar);
    -webkit-app-region: drag;
  }
  .head {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 10px 18px 10px 28px;
    border-bottom: 1px solid var(--rule);
  }
  .what {
    flex: 1;
    min-width: 0;
  }
  h1 {
    margin: 0;
    font-size: 17px;
    font-weight: 600;
    line-height: 1.25;
    text-wrap: balance;
    -webkit-app-region: no-drag;
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    column-gap: 14px;
    margin: 3px 0 0;
    font-size: 12.5px;
    color: var(--muted);
  }
  .meta a {
    -webkit-app-region: no-drag;
  }
  .busy {
    color: var(--accent);
  }
  .star {
    -webkit-app-region: no-drag;
    font-size: 17px;
    line-height: 1;
    padding: 5px;
    color: var(--faint);
    border-radius: 5px;
  }
  .star.on {
    color: var(--k-prediction);
  }
  .views {
    -webkit-app-region: no-drag;
    display: flex;
    padding: 2px;
    border-radius: 7px;
    background: var(--sunk);
  }
  .views button {
    padding: 4px 12px;
    border-radius: 5px;
    font-size: 13px;
    font-weight: 500;
    color: var(--muted);
  }
  .views button.on {
    background: var(--surface);
    color: var(--ink);
    box-shadow: 0 0 0 1px var(--rule);
  }
  .notice {
    margin: 0;
    padding: 9px 28px;
    font-size: 13px;
    color: var(--disputed);
    border-bottom: 1px solid var(--rule);
  }
  .body {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }
  .body.with-sources {
    grid-template-columns: minmax(0, 1fr) 400px;
  }
  .view {
    min-width: 0;
    min-height: 0;
    position: relative;
  }
  .waiting {
    margin: 0;
    padding: 40px 28px;
    color: var(--muted);
  }
  .blank {
    padding: 12vh 0 0 12%;
    max-width: 640px;
  }
  .lead {
    margin: 0 0 28px;
    font: 28px/1.2 var(--read);
    text-wrap: balance;
  }
  dl {
    display: grid;
    grid-template-columns: max-content 1fr;
    align-items: center;
    gap: 10px 20px;
    margin: 0;
    color: var(--muted);
  }
  dt {
    display: flex;
    gap: 4px;
  }
  kbd {
    display: grid;
    place-items: center;
    min-width: 24px;
    height: 24px;
    padding: 0 7px;
    border: 1px solid var(--rule);
    border-bottom-width: 2px;
    border-radius: 5px;
    background: var(--surface);
    color: var(--ink);
    font: 500 12.5px/1 var(--ui);
  }
  dd {
    margin: 0;
  }
</style>
