<script lang="ts">
  const paths = {
    eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
    "eye-off": "M3 3l18 18M9.7 5.3A11 11 0 0 1 12 5c6.5 0 10 7 10 7s-.8 1.7-2.6 3.5M6 7C3.4 9 2 12 2 12s3.5 7 10 7a11 11 0 0 0 5-1.2M10 10a3 3 0 0 0 4 4",
    copy: "M10 8h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2ZM15 5V4a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h1",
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
