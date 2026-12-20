<script lang="ts">
  // Tally marks: one stroke per person, struck through in fives, as on a count sheet.
  let { n, max = 25 }: { n: number; max?: number } = $props();

  const shown = $derived(Math.min(n, max));
  const groups = $derived(Math.ceil(shown / 5));
  const strokes = $derived.by(() => {
    const paths: string[] = [];
    for (let g = 0; g < groups; g += 1) {
      const x = g * 23;
      const inGroup = Math.min(5, shown - g * 5);
      for (let i = 0; i < Math.min(4, inGroup); i += 1) paths.push(`M${x + 2 + i * 4.5} 2v12`);
      if (inGroup === 5) paths.push(`M${x - 0.5} 12.5L${x + 18} 3.5`);
    }
    return paths.join('');
  });
</script>

<span class="tally">
  <svg width={groups * 23 - 3} height="16" viewBox="0 0 {groups * 23 - 3} 16" aria-hidden="true">
    <path d={strokes} />
  </svg>
  {#if n > max}<span class="more">+</span>{/if}
</span>

<style>
  .tally {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    vertical-align: middle;
  }
  svg {
    display: block;
    overflow: visible;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
  }
  .more {
    font-weight: 600;
  }
</style>
