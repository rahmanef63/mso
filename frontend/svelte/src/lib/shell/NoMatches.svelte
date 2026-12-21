<script lang="ts">
  let { message, reset }: { message: string; reset: () => void } = $props();

  function clear(event: MouseEvent) {
    const origin = event.currentTarget as HTMLElement;
    // The reset control disappears with this state. Return to this window's search.
    const search = origin.closest(".win-body")?.querySelector<HTMLInputElement>('input[type="search"]');
    reset();
    search?.focus();
  }
</script>

<div class="no-matches">
  <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
    <circle cx="10" cy="10" r="7" /><path d="m15 15 6 6M7 10h6" stroke-linecap="round" />
  </svg>
  <p role="status">{message}</p>
  <button type="button" onclick={clear}>Clear filters</button>
</div>

<style>
  .no-matches {
    display: grid;
    justify-items: center;
    gap: var(--feature-gap);
    padding: 2rem var(--feature-gap, 0.75rem);
    text-align: center;
  }
  svg { color: var(--muted); }
  p { margin: 0; max-width: 44ch; overflow-wrap: anywhere; }
  button { min-height: var(--ui-control-height); }
</style>
