<script lang="ts">
  import type { RoomPage } from "./assistant-types";
  let { page, onPage }: {page: RoomPage; onPage: (page: RoomPage) => void} = $props();
  const links = [
    ["chat", "Chat", "M20 11.5a8.5 8.5 0 0 1-12 7.8L3 21l1.7-5A8.5 8.5 0 1 1 20 11.5Z"],
    ["agents", "Agents", "M15 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0Zm4-3a4 4 0 0 1 0 7.5M21 21v-2a4 4 0 0 0-3-3.8"],
    ["activity", "Activity history", "M3 4v5h5m-4.5 0a9 9 0 1 1 0 6M12 7v5l3 2"],
  ] as const;
</script>

<nav aria-label="Alfa views">
  {#each links as [id, title, path]}
    <button type="button" aria-current={page === id ? "page" : undefined} onclick={() => onPage(id)}>
      <svg width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d={path} />
      </svg>
      {title}
    </button>
  {/each}
</nav>

<style>
  nav { display: grid; gap: 0.125rem; }
  button { display: flex; align-items: center; gap: 0.6rem; padding: 0.375rem 0.5rem; background: transparent;
    color: var(--text); font-weight: 500; border: none; text-align: left; border-radius: var(--ui-control-radius); }
  button[aria-current], button:hover { background: var(--fill); }
  button[aria-current] { font-weight: 650; }
  svg { color: var(--muted); flex: none; }
</style>
