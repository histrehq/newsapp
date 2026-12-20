<script lang="ts">
  import { tick } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import { VList } from 'virtua/svelte';
  import type { Comment } from '@shared/types';
  import { age, plural } from '../lib/format';
  import { app } from '../lib/state.svelte';

  type Row = { head: true; id: 0 } | (Comment & { head?: false });

  const collapsed = new SvelteSet<number>();
  let vlist: ReturnType<typeof VList> | undefined = $state();
  let flash = $state<number | null>(null);

  const comments = $derived(app.thread?.comments ?? []);
  const story = $derived(app.thread?.story ?? null);
  const since = $derived(app.thread?.previouslyOpened ?? null);

  /** How many replies sit under each comment, for the label of a collapsed one. */
  const replies = $derived.by(() => {
    const counts = new Map<number, number>();
    const stack: Comment[] = [];
    for (const c of comments) {
      while (stack.length > 0 && stack[stack.length - 1].depth >= c.depth) stack.pop();
      for (const ancestor of stack) counts.set(ancestor.id, (counts.get(ancestor.id) ?? 0) + 1);
      stack.push(c);
    }
    return counts;
  });

  /** For each comment, the part of the digest it stands behind, if there is one. */
  const labels = $derived.by(() => {
    const map = new Map<number, { id: string | null; text: string; heading: string }>();
    const digest = app.digest;
    if (!digest) return map;
    const add = (ids: number[], label: { id: string | null; text: string; heading: string }): void => {
      for (const c of ids) if (!map.has(c)) map.set(c, label);
    };
    for (const f of digest.findings) add(f.comments, { id: f.id, text: f.text, heading: 'Finding' });
    for (const d of digest.deeper) add(d.comments, { id: d.id, text: d.text, heading: 'Go deeper' });
    // A comment in one of the usual arguments is only named, so it can be passed over.
    for (const g of digest.usual) add(g.comments, { id: null, text: g.line, heading: `Usual argument: ${g.label}` });
    return map;
  });
  const noContent = $derived(new Set(app.digest?.noContent ?? []));

  const rows = $derived.by(() => {
    const out: Row[] = [{ head: true, id: 0 }];
    let skipBelow = Infinity;
    for (const c of comments) {
      if (c.depth > skipBelow) continue;
      skipBelow = Infinity;
      if (collapsed.has(c.id)) skipBelow = c.depth;
      if (app.hideNoContent && noContent.has(c.id) && !collapsed.has(c.id)) continue;
      out.push(c);
    }
    return out;
  });

  function toggle(id: number): void {
    if (collapsed.has(id)) collapsed.delete(id);
    else collapsed.add(id);
  }

  // A new thread starts with nothing collapsed.
  $effect(() => {
    void app.openId;
    collapsed.clear();
  });

  // Jump to a comment: open whatever hides it, scroll there, and mark it for a moment.
  $effect(() => {
    const target = app.jump;
    if (!target || comments.length === 0) return;
    const at = comments.findIndex((c) => c.id === target.comment);
    if (at < 0) return;
    let depth = comments[at].depth;
    for (let i = at - 1; i >= 0 && depth > 0; i -= 1) {
      if (comments[i].depth < depth) {
        collapsed.delete(comments[i].id);
        depth = comments[i].depth;
      }
    }
    void tick().then(() => {
      const index = rows.findIndex((r) => r.id === target.comment);
      if (index >= 0) vlist?.scrollToIndex(index, { align: 'start', offset: -12 });
      flash = target.comment;
      setTimeout(() => {
        if (flash === target.comment) flash = null;
      }, 1800);
    });
  });

  // n and p: the next or previous top-level comment from where the view is scrolled to.
  $effect(() => {
    app.stepComment = (direction) => {
      if (!vlist) return;
      const here = vlist.findItemIndex(vlist.getScrollOffset() + 14);
      let i = here + direction;
      while (i > 0 && i < rows.length) {
        const row = rows[i];
        if (!row.head && row.depth === 0) break;
        i += direction;
      }
      if (i >= 0 && i < rows.length) vlist.scrollToIndex(i, { align: 'start', offset: -12 });
    };
    return () => {
      app.stepComment = null;
    };
  });
</script>

<div class="wrap">
{#if app.digest && noContent.size > 0}
  <label class="filter">
    <input type="checkbox" bind:checked={app.hideNoContent} />
    Hide {plural(noContent.size, 'comment')} with nothing to record
  </label>
{/if}

<div class="list">
<VList bind:this={vlist} data={rows} getKey={(row) => row.id} style="height: 100%;" bufferSize={600}>
  {#snippet children(row)}
    {#if row.head}
      <div class="top">
        {#if story?.html}
          <div class="comment-body selectable story-text">{@html story.html}</div>
        {/if}
        {#if comments.length === 0}
          <p class="none">No comments yet.</p>
        {/if}
      </div>
    {:else}
      {const isCollapsed = $derived(collapsed.has(row.id))}
      {const label = $derived(labels.get(row.id))}
      <article
        class={['c', { new: since !== null && row.created > since, flash: flash === row.id, root: row.depth === 0 }]}
        style:--depth={Math.min(row.depth, 12)}
      >
        <header>
          <button
            class="who"
            aria-expanded={!isCollapsed}
            title={isCollapsed ? 'Expand' : 'Collapse'}
            onclick={() => toggle(row.id)}
          >
            <span class="fold" aria-hidden="true">{isCollapsed ? '+' : '−'}</span>
            {row.author}
          </button>
          <span class="when num">{age(row.created)}</span>
          {#if isCollapsed && (replies.get(row.id) ?? 0) > 0}
            <span class="when">{plural(replies.get(row.id) ?? 0, 'reply', 'replies')} hidden</span>
          {/if}
          {#if since !== null && row.created > since}<span class="fresh">New</span>{/if}
          {#if label?.id}
            {const id = $derived(label.id)}
            <button
              class="label marked"
              title={label.text}
              onclick={() => {
                app.setView('digest');
                app.selectedStatement = id;
              }}
            >
              {label.heading}
            </button>
          {:else if label}
            <span class="label quiet" title={label.text}>{label.heading}</span>
          {:else if noContent.has(row.id)}
            <span class="label quiet">Nothing to record</span>
          {/if}
        </header>
        {#if !isCollapsed}
          <div class="comment-body selectable">{@html row.html}</div>
        {/if}
      </article>
    {/if}
  {/snippet}
</VList>
</div>
</div>

<style>
  .wrap {
    display: flex;
    flex-direction: column;
    height: 100%;
  }
  .list {
    flex: 1;
    min-height: 0;
  }
  .filter {
    display: flex;
    gap: 6px;
    align-items: center;
    padding: 7px 28px;
    border-bottom: 1px solid var(--rule);
    font-size: 12.5px;
    color: var(--muted);
  }
  .top {
    padding: 14px 28px 4px;
    max-width: 860px;
  }
  .story-text {
    padding-bottom: 14px;
    border-bottom: 1px solid var(--rule);
  }
  .none {
    color: var(--muted);
  }
  .c {
    --indent: calc(var(--depth) * 20px);
    position: relative;
    max-width: calc(820px + var(--indent));
    padding: 7px 28px 9px calc(28px + var(--indent));
  }
  .c.root {
    margin-top: 10px;
    padding-top: 14px;
    border-top: 1px solid var(--rule);
  }
  /* One guide line per level of nesting. */
  .c::before {
    content: '';
    position: absolute;
    left: 28px;
    top: 0;
    bottom: 0;
    width: var(--indent);
    background: repeating-linear-gradient(to right, var(--rule) 0 1px, transparent 1px 20px);
    transform: translateX(-10px);
    pointer-events: none;
  }
  .c.root::before {
    display: none;
  }
  .c.new::after,
  .c.flash::after {
    content: '';
    position: absolute;
    left: calc(18px + var(--indent));
    top: 6px;
    bottom: 6px;
    width: 3px;
    border-radius: 2px;
    background: var(--accent);
  }
  .c.flash {
    background: var(--accent-soft);
  }
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    column-gap: 10px;
    margin-bottom: 3px;
    font-size: 12.5px;
  }
  .who {
    font-weight: 600;
    color: var(--ink);
  }
  .fold {
    display: inline-block;
    width: 12px;
    color: var(--faint);
    font-weight: 400;
  }
  .when {
    color: var(--muted);
  }
  .fresh {
    color: var(--accent);
    font-weight: 600;
  }
  .label {
    max-width: 320px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12px;
    color: var(--muted);
  }
  button.label:hover {
    text-decoration: underline;
  }
  .label.quiet {
    color: var(--faint);
  }
  .label.marked {
    color: var(--accent);
    font-weight: 600;
  }
</style>
