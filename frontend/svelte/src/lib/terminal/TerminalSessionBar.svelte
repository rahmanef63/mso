<script lang="ts">
  // Pocket session card. The terminal screen stays the feature; this card is the
  // only chrome under it. On a phone the hint opens the soft keyboard and the
  // extra-key row. On a desktop it focuses the emulator.
  let {
    title,
    count,
    keyboardOpen = false,
    onkeyboard,
  }: {
    title: string;
    count: number;
    keyboardOpen?: boolean;
    onkeyboard: () => void;
  } = $props();

  const countLabel = $derived(count === 1 ? "1 tab" : `${count} tabs`);
  const hint = $derived(keyboardOpen ? "Hide keyboard" : "Tap to show keyboard");
</script>

<button
  type="button"
  class="session"
  aria-pressed={keyboardOpen}
  aria-label={keyboardOpen ? "Hide keyboard" : "Show keyboard"}
  onclick={onkeyboard}
>
  <span class="title">{title}</span>
  <span class="count">{countLabel}</span>
  <span class="hint">{hint}</span>
</button>

<style>
  .session {
    flex: 1 1 auto; display: grid; grid-template-columns: minmax(0, 1fr) auto;
    gap: 0.125rem 0.75rem; min-width: 0; min-height: 2.75rem; padding: 0.5rem 0.75rem;
    border: 1px solid var(--border); border-radius: var(--feature-panel-radius, 0.75rem); background: var(--feature-panel, var(--surface));
    color: var(--text); text-align: left; cursor: pointer;
  }
  .session:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .title {
    font-size: 0.8125rem; font-weight: 600; overflow: hidden;
    text-overflow: ellipsis; white-space: nowrap;
  }
  .count { font-size: 0.75rem; color: var(--muted); font-variant-numeric: tabular-nums; }
  .hint {
    grid-column: 1 / -1; font-size: 0.75rem; color: var(--muted);
    position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
    overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0;
  }
  @container feature (max-width: 640px) {
    .hint { position: static; width: auto; height: auto; margin: 0; overflow: visible; clip: auto; white-space: normal; }
  }
  :global(.workspace[data-chrome="ios"]) .hint,
  :global(.workspace[data-chrome="android"]) .hint {
    position: static; width: auto; height: auto; margin: 0; overflow: visible; clip: auto; white-space: normal;
  }
</style>
