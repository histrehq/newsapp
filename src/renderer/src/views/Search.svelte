<script lang="ts">
  import type { SearchHit } from '@shared/types';
  import { age } from '../lib/format';
  import { api, app } from '../lib/state.svelte';

  let query = $state('');
  let remote = $state(false);
  let hits = $state.raw<SearchHit[]>([]);
  let at = $state(0);
  let busy = $state(false);
  let failed = $state('');
  let input: HTMLInputElement | undefined = $state();
  let list: HTMLElement | undefined = $state();

  const WHAT: Record<SearchHit['kind'], string> = {
    story: 'Story',
    comment: 'Comment',
    article: 'Article',
    digest: 'Digest',
  };

  $effect(() => input?.focus());

  // Local results come as you type; a remote search waits for a pause.
  $effect(() => {
    const q = query.trim();
    const where = remote;
    failed = '';
    if (q === '') {
      hits = [];
      return;
    }
    busy = where;
    const timer = setTimeout(
      () => {
        api
          .call(where ? 'search.remote' : 'search.local', q)
          .then((found) => {
            if (query.trim() !== q || remote !== where) return;
            hits = found;
            at = 0;
            asked = { query: q, remote: where, hits: found.length };
          })
          .catch((err: Error) => {
            failed = err.message;
          })
          .finally(() => {
            busy = false;
          });
      },
      where ? 350 : 60,
    );
    return () => clearTimeout(timer);
  });

  // The last search that returned is written once, when the panel closes.
  let asked: { query: string; remote: boolean; hits: number } | null = null;
  $effect(() => () => {
    if (asked) app.track('search', null, asked);
  });

  function choose(hit: SearchHit): void {
    app.track('search.open', hit.root, { query: query.trim(), remote, kind: hit.kind, row: hits.indexOf(hit) + 1 });
    app.overlay = null;
    void app.open(hit.root, hit.comment);
  }

  function onKey(e: KeyboardEvent): void {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      at = Math.min(hits.length - 1, Math.max(0, at + (e.key === 'ArrowDown' ? 1 : -1)));
      list?.children[at]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && hits[at]) {
      choose(hits[at]);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      remote = !remote;
    }
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="veil" onclick={() => (app.overlay = null)}>
  <div class="panel" role="dialog" tabindex="-1" aria-label="Search" onclick={(e) => e.stopPropagation()}>
    <input
      bind:this={input}
      bind:value={query}
      onkeydown={onKey}
      type="text"
      placeholder={remote ? 'Search all of Hacker News' : 'Search what you have read. Add author:name to narrow it'}
      spellcheck="false"
    />
    <div class="where">
      <button class={{ on: !remote }} onclick={() => (remote = false)}>On this Mac</button>
      <button class={{ on: remote }} onclick={() => (remote = true)}>All of Hacker News</button>
      <span class="hint">Tab switches, Enter opens</span>
    </div>
    <ol bind:this={list}>
      {#each hits as hit, i (hit.kind + hit.root + (hit.comment ?? ''))}
        <li>
          <button class={['hit', { at: i === at }]} onclick={() => choose(hit)} onmousemove={() => (at = i)}>
            <span class="line">
              <span class="what">{WHAT[hit.kind]}</span>
              <span class="title">{hit.title}</span>
              <span class="by num">{hit.author}, {age(hit.created)}</span>
            </span>
            {#if hit.snippet}<span class="snippet">{@html hit.snippet}</span>{/if}
          </button>
        </li>
      {/each}
    </ol>
    {#if failed}
      <p class="note bad">The search failed: {failed}</p>
    {:else if query.trim() !== '' && hits.length === 0 && !busy}
      <p class="note">
        {remote ? 'Nothing found on Hacker News.' : 'Nothing in what you have read. Press Tab to search all of Hacker News.'}
      </p>
    {:else if busy}
      <p class="note">Searching.</p>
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
    padding-top: 11vh;
  }
  .panel {
    width: min(760px, 88vw);
    max-height: 72vh;
    display: flex;
    flex-direction: column;
    background: var(--surface);
    border: 1px solid var(--rule);
    border-radius: 10px;
    box-shadow: 0 24px 60px -20px rgb(0 0 0 / 0.45);
    overflow: hidden;
  }
  input {
    border: 0;
    outline: 0;
    padding: 18px 20px 12px;
    background: none;
    color: var(--ink);
    font: 20px/1.3 var(--read);
  }
  input::placeholder {
    color: var(--faint);
  }
  .where {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 0 16px 10px;
    border-bottom: 1px solid var(--rule);
    font-size: 12.5px;
  }
  .where button {
    padding: 3px 9px;
    border-radius: 5px;
    font-weight: 500;
    color: var(--muted);
  }
  .where button.on {
    background: var(--ink);
    color: var(--paper);
  }
  .hint {
    margin-left: auto;
    color: var(--faint);
  }
  ol {
    list-style: none;
    margin: 0;
    padding: 6px;
    overflow-y: auto;
  }
  .hit {
    display: block;
    width: 100%;
    text-align: left;
    padding: 8px 12px;
    border-radius: 6px;
  }
  .hit.at {
    background: var(--sunk);
  }
  .line {
    display: flex;
    align-items: baseline;
    gap: 10px;
  }
  .what {
    flex: none;
    width: 62px;
    font-size: 12px;
    font-weight: 600;
    color: var(--muted);
  }
  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 600;
  }
  .by {
    flex: none;
    font-size: 12px;
    color: var(--muted);
  }
  .snippet {
    display: block;
    margin: 2px 0 0 72px;
    font-size: 13px;
    line-height: 1.4;
    color: var(--muted);
    overflow-wrap: anywhere;
  }
  .note {
    margin: 0;
    padding: 14px 20px 18px;
    color: var(--muted);
  }
  .bad {
    color: var(--disputed);
  }
</style>
