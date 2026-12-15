<script lang="ts">
  const paths = {
    refresh: "M20 4v6h-6M4 20v-6h6M4.8 9A8 8 0 0 1 20 10M4 14a8 8 0 0 0 15.2 1",
    computer: "M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM12 17v4m-4 0h8",
    phone: "M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2ZM11 19h2",
    terminal: "M3 5h18v14H3ZM7 9l3 3-3 3m6 0h4",
  };
  let { name, size = 18 }: { name: keyof typeof paths | 'chevron-right' | 'search' | 'xmark' | 'lock' | 'trash'; size?: number } = $props();
</script>

<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.75" aria-hidden="true">
  {#if name === "search" || name === "chevron-right" || name === "xmark" || name === "lock" || name === "trash"}
    <use href="#g-{name}" />
  {:else}
    <path d={paths[name]} />
  {/if}
</svg>
