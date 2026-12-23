<script lang="ts">
  let { workspace = $bindable(false), kanban = $bindable(), onRefresh, loading }: {
    workspace: boolean; kanban?: boolean; onRefresh?: () => void; loading: boolean;
  } = $props();
</script>

<div class="views">
  <div role="group" aria-label="Activity scope">
    <button type="button" aria-pressed={!workspace} onclick={() => workspace = false}>This chat</button>
    <button type="button" aria-pressed={workspace} onclick={() => workspace = true}>Workspace</button>
  </div>
  {#if kanban !== undefined}
    <div role="group" aria-label="Agents layout">
      <button type="button" aria-pressed={!kanban} onclick={() => kanban = false}>Table</button>
      <button type="button" aria-pressed={kanban} onclick={() => kanban = true}>Kanban</button>
    </div>
  {/if}
  {#if workspace && onRefresh}
    <button type="button" disabled={loading} onclick={onRefresh}>{loading ? "Refreshing…" : "Refresh"}</button>
  {/if}
</div>

<style>
  .views, [role="group"] { display: flex; gap: 0.35em; align-items: center; flex-wrap: wrap; }
  .views { justify-content: space-between; margin-bottom: var(--feature-gap); }
  button { font-size: 0.97em; padding: 0.35em 0.85em; background: transparent; color: var(--muted); border-radius: 999px; }
  [aria-pressed="true"], button:hover { background: var(--fill); color: var(--text); }
  [aria-pressed="true"] { font-weight: 600; }
</style>
