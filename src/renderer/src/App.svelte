<script lang="ts">
  import { onMount } from 'svelte';
  import { api, app } from './lib/state.svelte';
  import Dashboard from './views/Dashboard.svelte';
  import Search from './views/Search.svelte';
  import SettingsPanel from './views/Settings.svelte';
  import StoryList from './views/StoryList.svelte';
  import ThreadPane from './views/ThreadPane.svelte';

  onMount(() => {
    void app.init();
  });

  function onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      if (app.overlay) app.overlay = null;
      else if (app.sources) app.closeSources();
      else (document.activeElement as HTMLElement | null)?.blur();
      return;
    }
    const target = e.target as HTMLElement;
    if (target.closest('input, textarea, select') || app.overlay) return;
    if (e.metaKey || e.ctrlKey || e.altKey) {
      if (e.metaKey && e.key === 'k') {
        e.preventDefault();
        app.overlay = 'search';
      }
      if (e.metaKey && e.key === ',') {
        e.preventDefault();
        app.overlay = 'settings';
      }
      return;
    }
    const act: Record<string, () => void> = {
      j: () => app.moveCursor(1),
      k: () => app.moveCursor(-1),
      Enter: () => {
        // A focused button handles Enter itself.
        if (target.closest('button, a')) return;
        if (app.cursor !== null) void app.open(app.cursor);
      },
      o: () => {
        if (app.cursor !== null) void app.open(app.cursor);
      },
      '1': () => app.setView('digest'),
      '2': () => app.setView('original'),
      '3': () => app.setView('article'),
      n: () => app.stepComment?.(1),
      p: () => app.stepComment?.(-1),
      r: () => app.refreshThread(),
      R: () => app.refreshLive(),
      '[': () => app.stepSlot(-1),
      ']': () => app.stepSlot(1),
      l: () => (app.mode === 'live' ? app.leaveLive() : void app.enterLive()),
      s: () => void app.toggleStar(),
      x: () => {
        if (!app.revealCursor()) void app.toggleSkip();
      },
      u: () => {
        if (!app.revealCursor()) void app.markUnread();
      },
      '/': () => {
        app.overlay = 'search';
      },
      ',': () => {
        app.overlay = 'settings';
      },
      d: () => {
        app.overlay = 'dashboard';
      },
    };
    const run = act[e.key];
    if (!run) return;
    if (e.key !== 'Enter') e.preventDefault();
    run();
  }

  // Links inside comments and articles open in the browser, never in this window.
  function onClick(e: MouseEvent): void {
    const link = (e.target as HTMLElement).closest('a[href]');
    if (!link) return;
    e.preventDefault();
    const where = link.closest('.deeper')
      ? 'go deeper'
      : link.closest('.digest')
        ? 'digest'
        : link.closest('.prose')
          ? 'article'
          : link.closest('article.c, aside')
            ? 'comment'
            : link.closest('.head')
              ? 'story link'
              : 'other';
    app.track('link', app.openId, { url: (link as HTMLAnchorElement).href, where });
    api.openExternal((link as HTMLAnchorElement).href);
  }

  // The page view of an original article is a native layer above the window; it has to
  // step aside while a panel is open.
  $effect(() => {
    if (app.overlay) api.hidePage();
  });
</script>

<svelte:window
  onkeydown={onKey}
  onpagehide={() => app.windowClosing()}
  ononline={() => app.cameOnline()}
/>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="shell" onclick={onClick}>
  <StoryList />
  <ThreadPane />
</div>

{#if app.overlay === 'search'}
  <Search />
{:else if app.overlay === 'settings'}
  <SettingsPanel />
{:else if app.overlay === 'dashboard'}
  <Dashboard />
{/if}

<style>
  .shell {
    display: grid;
    grid-template-columns: 372px minmax(0, 1fr);
    height: 100%;
  }
</style>
