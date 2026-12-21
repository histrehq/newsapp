<script lang="ts">
  import type { Ahead, Spend, Thinking } from '@shared/types';
  import { money, plural, tokens } from '../lib/format';
  import { MAX_TEXT, MIN_TEXT, api, app } from '../lib/state.svelte';

  let key = $state('');
  let keyNote = $state('');
  let spend = $state<Spend | null>(null);

  $effect(() => {
    void api.call('spend.total').then((s) => (spend = s));
  });

  const AHEAD: { id: Ahead; label: string }[] = [
    { id: 'edition', label: 'Every story of an edition, as soon as it arrives' },
    { id: 'next', label: 'Only the story after the one I am reading' },
    { id: 'off', label: 'Nothing' },
  ];
  const whole = (value: string, least: number, most: number, fallback: number): number => {
    const n = Math.round(Number(value));
    return Number.isFinite(n) && value.trim() !== '' ? Math.min(most, Math.max(least, n)) : fallback;
  };

  async function saveKey(): Promise<void> {
    const ok = await api.setKey(key);
    keyNote = ok ? 'Key saved in the keychain.' : 'The key could not be saved.';
    if (ok) key = '';
  }

  async function removeKey(): Promise<void> {
    await api.clearKey();
    keyNote = 'Key removed.';
  }

  const THINKING: { id: Thinking; label: string }[] = [
    { id: 'none', label: 'Off: fastest and cheapest' },
    { id: 'low', label: 'Low' },
    { id: 'high', label: 'High: slowest, most careful' },
  ];
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="veil" onclick={() => (app.overlay = null)}>
  <div class="panel" role="dialog" tabindex="-1" aria-label="Settings" onclick={(e) => e.stopPropagation()}>
    <header>
      <h2>Settings</h2>
      <button class="btn" onclick={() => (app.overlay = null)}>Done</button>
    </header>

    <section>
      <h3>DeepSeek API key</h3>
      <p class="help">
        Distilling sends a thread's public text, and the article's when there is one, to DeepSeek with
        your key. The key is encrypted with your Mac's keychain and never shown again.
      </p>
      <p class="state">{app.keyPresent ? 'A key is saved.' : 'No key is saved.'}</p>
      <form
        class="row"
        onsubmit={(e) => {
          e.preventDefault();
          void saveKey();
        }}
      >
        <input type="password" bind:value={key} placeholder="sk-…" autocomplete="off" spellcheck="false" />
        <button class="btn primary" type="submit" disabled={key.trim() === ''}>
          {app.keyPresent ? 'Replace key' : 'Save key'}
        </button>
        {#if app.keyPresent}
          <button class="btn" type="button" onclick={() => void removeKey()}>Remove key</button>
        {/if}
      </form>
      {#if keyNote}<p class="help">{keyNote}</p>{/if}
    </section>

    <section>
      <h3>Editions</h3>
      <p class="help">
        Two editions a day, each made once from the stories posted since the one before. Between
        them there is nothing new to check.
      </p>
      <label class="field">
        <span>Morning edition at</span>
        <input
          type="time"
          value={app.settings.morningAt}
          onchange={(e) => e.currentTarget.value && void app.saveSettings({ morningAt: e.currentTarget.value })}
        />
      </label>
      <label class="field">
        <span>Evening edition at</span>
        <input
          type="time"
          value={app.settings.eveningAt}
          onchange={(e) => e.currentTarget.value && void app.saveSettings({ eveningAt: e.currentTarget.value })}
        />
      </label>
      <label class="sections">
        <span>Sections</span>
        <textarea
          rows="8"
          spellcheck="false"
          value={app.settings.sections}
          onchange={(e) => void app.saveSettings({ sections: e.currentTarget.value })}
        ></textarea>
      </label>
      <p class="help">
        Every edition is laid out in these sections, in this order, so it has the same shape each
        time. One to a line: a short name, then after a colon what belongs there. "AI / Models"
        puts Models under a heading AI. A story that fits none goes
        under "Elsewhere". Changes apply from the next edition.
      </p>
    </section>

    <section>
      <h3>Distilling</h3>
      <label class="check">
        <input
          type="checkbox"
          checked={app.settings.autoDistil}
          onchange={(e) => void app.saveSettings({ autoDistil: e.currentTarget.checked })}
        />
        Distil a thread when I open it
      </label>
      <label class="field">
        <span>Only threads with at least</span>
        <input
          type="number"
          min="3"
          max="5000"
          value={app.settings.autoDistilMin}
          onchange={(e) => void app.saveSettings({ autoDistilMin: Math.max(3, Number(e.currentTarget.value) || 40) })}
        />
        <span>comments</span>
      </label>
      <p class="help">Editions leave out stories with fewer comments than this, however many points they have.</p>
      <label class="field">
        <span>Model</span>
        <input
          type="text"
          class="wide"
          value={app.settings.model}
          spellcheck="false"
          onchange={(e) => void app.saveSettings({ model: e.currentTarget.value.trim() || 'deepseek-flash' })}
        />
      </label>
      <label class="field">
        <span>Thinking before answering</span>
        <select
          value={app.settings.thinking}
          onchange={(e) => void app.saveSettings({ thinking: e.currentTarget.value as Thinking })}
        >
          {#each THINKING as t (t.id)}
            <option value={t.id}>{t.label}</option>
          {/each}
        </select>
      </label>

      <h4>Ahead of time</h4>
      <p class="help">
        A digest can take a minute or more to make. Made ahead, it is there when you open the story.
        Distilling ahead stops at four fifths of the daily budget below, so that a thread you open
        can still be distilled; the dashboard shows what it costs.
      </p>
      <label class="field">
        <span>Distil ahead</span>
        <select
          value={app.settings.distilAhead}
          onchange={(e) => void app.saveSettings({ distilAhead: e.currentTarget.value as Ahead })}
        >
          {#each AHEAD as a (a.id)}
            <option value={a.id}>{a.label}</option>
          {/each}
        </select>
      </label>
      <label class="field">
        <span>On the front page, the top</span>
        <input
          type="number"
          min="0"
          max="30"
          value={app.settings.distilLive}
          onchange={(e) => void app.saveSettings({ distilLive: whole(e.currentTarget.value, 0, 30, 10) })}
        />
        <span>{app.settings.distilLive > 0 ? 'stories, when I look at it' : 'none'}</span>
      </label>
      <label class="field">
        <span>At the same time</span>
        <input
          type="number"
          min="1"
          max="20"
          value={app.settings.distilAtOnce}
          onchange={(e) => void app.saveSettings({ distilAtOnce: whole(e.currentTarget.value, 1, 20, 10) })}
        />
        <span>{app.settings.distilAtOnce === 1 ? 'thread' : 'threads'}</span>
      </label>
    </section>

    <section>
      <h3>Spending</h3>
      <label class="field">
        <span>Daily budget</span>
        <span class="unit">$</span>
        <input
          type="number"
          min="0"
          step="0.25"
          value={app.settings.dailyBudget}
          onchange={(e) => void app.saveSettings({ dailyBudget: Math.max(0, Number(e.currentTarget.value) || 0) })}
        />
        <span>{app.settings.dailyBudget > 0 ? 'in any 24 hours' : 'no limit'}</span>
      </label>
      <p class="help">
        Once the last 24 hours have cost this much, nothing more is sent to the model until the
        total falls again. 0 sets no limit.
      </p>
      {#if spend}
        {#if app.settings.dailyBudget > 0}
          <div class="meter" aria-hidden="true">
            <span
              class={{ over: spend.costDay >= app.settings.dailyBudget }}
              style:width="{Math.min(100, (spend.costDay / app.settings.dailyBudget) * 100)}%"
            ></span>
          </div>
        {/if}
        <p class="help num">
          Last 24 hours: {spend.costDay === 0 ? 'nothing' : `$${spend.costDay.toFixed(2)}`}{app.settings.dailyBudget > 0
            ? ` of $${app.settings.dailyBudget.toFixed(2)}`
            : ''}.
          In all: {plural(spend.runs, 'request')}, {tokens(spend.tokensIn)} tokens sent,
          {tokens(spend.tokensOut)} received, {spend.runs === 0 ? 'nothing spent' : spend.cost < 0.005 ? money(spend.cost) : `about ${money(spend.cost)}`}.
          <button class="link" onclick={() => (app.overlay = 'dashboard')}>Cost by day</button>
        </p>
      {/if}
    </section>

    <section>
      <h3>Reading</h3>
      <label class="field">
        <span>Text size</span>
        <input
          type="range"
          min={MIN_TEXT}
          max={MAX_TEXT}
          step="1"
          value={app.settings.fontSize}
          oninput={(e) => void app.saveSettings({ fontSize: Number(e.currentTarget.value) })}
        />
        <span class="num">{app.settings.fontSize} px</span>
      </label>
      <p class="help">The whole window is drawn to match. Cmd + and Cmd − do the same; Cmd 0 goes back to 16 px.</p>
    </section>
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
    padding-top: 9vh;
  }
  .panel {
    width: min(620px, 88vw);
    max-height: 82vh;
    overflow-y: auto;
    background: var(--surface);
    border: 1px solid var(--rule);
    border-radius: 10px;
    box-shadow: 0 24px 60px -20px rgb(0 0 0 / 0.45);
    padding: 20px 26px 26px;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  h2 {
    margin: 0;
    font: 400 26px/1.2 var(--read);
  }
  section {
    margin-top: 22px;
    padding-top: 16px;
    border-top: 1px solid var(--rule);
  }
  h3 {
    margin: 0 0 6px;
    font-size: 15px;
    font-weight: 600;
  }
  h4 {
    margin: 18px 0 0;
    font-size: 13px;
    font-weight: 600;
  }
  .help {
    margin: 6px 0;
    max-width: 58ch;
    font-size: 13px;
    color: var(--muted);
  }
  .state {
    margin: 8px 0;
    font-weight: 600;
  }
  .row {
    display: flex;
    gap: 8px;
  }
  input[type='password'],
  input[type='text'],
  input[type='number'],
  input[type='time'],
  select {
    height: 28px;
    padding: 0 8px;
    border: 1px solid var(--rule);
    border-radius: 5px;
    background: var(--paper);
    color: var(--ink);
    font: 13px var(--ui);
  }
  .sections {
    display: grid;
    gap: 6px;
    margin-top: 10px;
  }
  textarea {
    width: 100%;
    box-sizing: border-box;
    padding: 8px 10px;
    border: 1px solid var(--rule);
    border-radius: 5px;
    background: var(--paper);
    color: var(--ink);
    font: 13px/1.45 var(--ui);
    resize: vertical;
  }
  input[type='password'] {
    flex: 1;
    font-family: var(--code);
  }
  input[type='number'] {
    width: 72px;
  }
  .wide {
    width: 220px;
    font-family: var(--code);
  }
  .check,
  .field {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 10px;
  }
  .field > span:first-child {
    min-width: 176px;
    color: var(--muted);
  }
  .unit {
    margin-right: -4px;
    color: var(--muted);
  }
  .meter {
    max-width: 58ch;
    height: 3px;
    margin-top: 12px;
    background: var(--rule);
  }
  .meter span {
    display: block;
    height: 100%;
    background: var(--ink);
  }
  .meter .over {
    background: var(--disputed);
  }
</style>
