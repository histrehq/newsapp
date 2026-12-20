<script lang="ts">
  import { api, app } from '../lib/state.svelte';

  let slot: HTMLDivElement | undefined = $state();

  const article = $derived(app.article);
  const url = $derived(app.openStory?.url ?? null);
  const showOriginal = $derived(app.articleMode === 'original' && url !== null);

  // The original page is a native view laid over this element; keep it where the element is.
  $effect(() => {
    if (!showOriginal || !slot || !url || app.overlay) return;
    const place = (): void => {
      if (!slot) return;
      const r = slot.getBoundingClientRect();
      api.showPage(
        url,
        { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) },
        app.openId,
      );
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(slot);
    window.addEventListener('resize', place);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', place);
      api.hidePage();
    };
  });
</script>

<div class="wrap">
  {#if url}
    <div class="strip">
      <div class="modes" role="tablist">
        <button class={{ on: !showOriginal }} role="tab" aria-selected={!showOriginal} onclick={() => app.setArticleMode('reader')}>
          Reader
        </button>
        <button class={{ on: showOriginal }} role="tab" aria-selected={showOriginal} onclick={() => app.setArticleMode('original')}>
          Original page
        </button>
      </div>
      <button
        class="link"
        onclick={() => {
          app.track('link', app.openId, { url, where: 'open in browser' });
          api.openExternal(url);
        }}
      >
        Open in browser
      </button>
    </div>
  {/if}

  {#if showOriginal}
    <div class="slot" bind:this={slot}></div>
  {:else if !url}
    <div class="scroll">
      <div class="prose selectable">
        <h1>{app.openStory?.title}</h1>
        {#if app.openStory?.html}
          {@html app.openStory.html}
        {:else}
          <p class="quiet">This story has no link and no text. The discussion is the story.</p>
        {/if}
      </div>
    </div>
  {:else if article?.status === 'ok'}
    <div class="scroll">
      <article class="prose selectable">
        <p class="source">{[article.site, article.byline === article.site ? '' : article.byline].filter(Boolean).join(', ')}</p>
        <h1>{article.title || app.openStory?.title}</h1>
        {@html article.html}
      </article>
    </div>
  {:else if article}
    <div class="failed">
      <p class="lead">Reader mode is not available for this page.</p>
      <p class="quiet">{app.articleLoading ? 'Trying again.' : article.reason}</p>
      <p class="actions">
        <button class="btn primary" onclick={() => app.setArticleMode('original')}>Show the original page</button>
        <button class="btn" disabled={app.articleLoading} onclick={() => app.retryArticle()}>Try again</button>
      </p>
    </div>
  {:else}
    <p class="loading">{app.articleLoading ? 'Fetching the article.' : 'The article is not loaded.'}</p>
  {/if}
</div>

<style>
  .wrap {
    display: flex;
    flex-direction: column;
    height: 100%;
  }
  .strip {
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 8px 28px;
    border-bottom: 1px solid var(--rule);
    font-size: 13px;
  }
  .modes {
    display: flex;
    gap: 2px;
  }
  .modes button {
    padding: 3px 10px;
    border-radius: 5px;
    font-weight: 500;
    color: var(--muted);
  }
  .modes button.on {
    background: var(--sunk);
    color: var(--ink);
  }
  .slot {
    flex: 1;
    min-height: 0;
    background: var(--sunk);
  }
  .scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }
  .prose {
    max-width: 70ch;
    padding: 34px 28px 90px 12%;
    box-sizing: content-box;
    font: calc(var(--read-size) + 2px) / 1.62 var(--read);
  }
  .source {
    margin: 0 0 8px;
    font: 500 13px/1.3 var(--ui);
    color: var(--muted);
  }
  .prose h1 {
    margin: 0 0 24px;
    font: 400 34px/1.12 var(--read);
    letter-spacing: -0.012em;
    text-wrap: balance;
  }
  .prose :global(h2),
  .prose :global(h3),
  .prose :global(h4) {
    margin: 1.8em 0 0.5em;
    font-family: var(--ui);
    font-weight: 600;
    line-height: 1.25;
  }
  .prose :global(h2) {
    font-size: 21px;
  }
  .prose :global(h3),
  .prose :global(h4) {
    font-size: 17px;
  }
  .prose :global(p) {
    margin: 0 0 1em;
  }
  .prose :global(img) {
    max-width: 100%;
    height: auto;
  }
  .prose :global(figure) {
    margin: 1.4em 0;
  }
  .prose :global(figcaption) {
    font: 13px/1.4 var(--ui);
    color: var(--muted);
  }
  .prose :global(blockquote) {
    margin: 1.2em 0;
    padding-left: 16px;
    border-left: 2px solid var(--rule);
    color: var(--muted);
  }
  .prose :global(pre) {
    font: 13px/1.5 var(--code);
    background: var(--sunk);
    padding: 12px 14px;
    border-radius: 4px;
    overflow-x: auto;
  }
  .prose :global(code) {
    font-family: var(--code);
    font-size: 0.86em;
  }
  .prose :global(table) {
    border-collapse: collapse;
    font: 14px/1.4 var(--ui);
  }
  .prose :global(th),
  .prose :global(td) {
    padding: 5px 10px;
    border-bottom: 1px solid var(--rule);
    text-align: left;
  }
  .failed {
    padding: 12vh 40px 0 12%;
    max-width: 680px;
  }
  .lead {
    margin: 0 0 10px;
    font: 28px/1.2 var(--read);
  }
  .quiet,
  .loading {
    color: var(--muted);
  }
  .failed .quiet {
    margin: 0 0 18px;
  }
  .actions {
    display: flex;
    gap: 10px;
    margin: 0;
  }
  .loading {
    margin: 0;
    padding: 40px 28px;
  }
</style>
