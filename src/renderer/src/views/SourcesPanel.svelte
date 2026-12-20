<script lang="ts">
  import { age, plural } from '../lib/format';
  import { app } from '../lib/state.svelte';

  const sources = $derived(app.sources);
  const comments = $derived.by(() => {
    const wanted = new Set(sources?.ids ?? []);
    return (app.thread?.comments ?? []).filter((c) => wanted.has(c.id));
  });
  const people = $derived(new Set(comments.map((c) => c.author)).size);
</script>

{#if sources}
  <aside aria-label="Source comments">
    <header>
      <div>
        <p class="heading">{sources.heading}</p>
        {#if sources.statement}<p class="statement selectable">{sources.statement}</p>{/if}
        <p class="count num">
          {plural(comments.length, 'comment')} from {plural(people, 'person', 'people')}, in their own words
        </p>
      </div>
      <button class="close" title="Close (Esc)" aria-label="Close" onclick={() => app.closeSources()}>×</button>
    </header>
    <ol>
      {#each comments as c (c.id)}
        <li>
          <p class="who">
            <strong>{c.author}</strong>
            <span class="num">{age(c.created)}</span>
            <button class="link" onclick={() => app.showComment(c.id)}>Show in thread</button>
          </p>
          <div class="comment-body selectable">{@html c.html}</div>
        </li>
      {/each}
    </ol>
    {#if app.selectedStatement}
      {const id = $derived(app.selectedStatement)}
      <footer>
        <button class="link" onclick={() => void app.flag(id, true)}>
          This misstates the comments. Hide it
        </button>
      </footer>
    {/if}
  </aside>
{/if}

<style>
  aside {
    display: flex;
    flex-direction: column;
    min-height: 0;
    border-left: 1px solid var(--rule);
    background: var(--paper);
  }
  header {
    display: flex;
    gap: 10px;
    padding: 16px 14px 14px 18px;
    border-bottom: 1px solid var(--rule);
  }
  header div {
    flex: 1;
    min-width: 0;
  }
  .heading {
    margin: 0;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--muted);
  }
  .statement {
    margin: 4px 0 0;
    font: 15.5px/1.4 var(--read);
  }
  .count {
    margin: 6px 0 0;
    font-size: 12.5px;
    color: var(--muted);
  }
  .close {
    align-self: flex-start;
    width: 26px;
    height: 26px;
    border-radius: 5px;
    font-size: 19px;
    line-height: 1;
    color: var(--muted);
  }
  .close:hover {
    background: var(--sunk);
    color: var(--ink);
  }
  ol {
    list-style: none;
    margin: 0;
    padding: 0 18px 20px;
    overflow-y: auto;
    flex: 1;
    min-height: 0;
  }
  li {
    padding: 14px 0;
    border-bottom: 1px solid var(--rule);
  }
  .who {
    display: flex;
    align-items: baseline;
    gap: 10px;
    margin: 0 0 4px;
    font-size: 12.5px;
    color: var(--muted);
  }
  .who strong {
    color: var(--ink);
  }
  .who .link {
    margin-left: auto;
  }
  footer {
    padding: 10px 18px;
    border-top: 1px solid var(--rule);
    font-size: 12.5px;
  }
</style>
