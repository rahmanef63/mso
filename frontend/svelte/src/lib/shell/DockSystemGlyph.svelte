<script lang="ts">
  // Drawn icon of a macOS dock system item (Launchpad, Mission Control, Trash) when it has no
  // image of its own.
  let { id }: { id: string } = $props();
</script>

{#if id === "launchpad"}
<svg viewBox="0 0 24 24" class="system-glyph" fill="currentColor">
  <rect x="3" y="3" width="4.5" height="4.5" rx="1.2" />
  <rect x="9.75" y="3" width="4.5" height="4.5" rx="1.2" />
  <rect x="16.5" y="3" width="4.5" height="4.5" rx="1.2" />
  <rect x="3" y="9.75" width="4.5" height="4.5" rx="1.2" />
  <rect x="9.75" y="9.75" width="4.5" height="4.5" rx="1.2" />
  <rect x="16.5" y="9.75" width="4.5" height="4.5" rx="1.2" />
  <rect x="3" y="16.5" width="4.5" height="4.5" rx="1.2" />
  <rect x="9.75" y="16.5" width="4.5" height="4.5" rx="1.2" />
  <rect x="16.5" y="16.5" width="4.5" height="4.5" rx="1.2" />
</svg>
{:else if id === "mission-control"}
<svg viewBox="0 0 24 24" class="system-glyph" fill="none" stroke="currentColor" stroke-width="1.8">
  <rect x="3" y="4" width="8" height="6" rx="1.5" />
  <rect x="13" y="4" width="8" height="8" rx="1.5" />
  <rect x="4" y="13" width="11" height="7" rx="1.5" />
</svg>
{:else}
<svg viewBox="0 0 60 60" class="trash-glyph" fill="none" stroke="#7c7c85" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
  <path d="M18 22h24M25 22v-2.5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2V22M21 22l1.6 18a2.4 2.4 0 0 0 2.4 2.2h10a2.4 2.4 0 0 0 2.4-2.2L41 22" />
</svg>
{/if}

<style>
  .system-glyph {
    width: 58%;
    height: 58%;
    color: #ffffff;
  }

  .trash-glyph {
    width: 100%;
    height: 100%;
    display: block;
  }
</style>
