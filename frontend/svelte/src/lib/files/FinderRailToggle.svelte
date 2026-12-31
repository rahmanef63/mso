<script lang="ts">
  let finderCollapsed = $state(false);
</script>

<button class="finder-rail-toggle" data-window-rail-toggle type="button" aria-label="Toggle sidebar" aria-expanded={!finderCollapsed}
  title={finderCollapsed ? "Show sidebar" : "Hide sidebar"} onclick={() => { finderCollapsed = !finderCollapsed; }}>
  <svg viewBox="0 0 20 18" width="18" height="16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
    <rect x="1" y="1.5" width="18" height="15" rx="3" /><path d="M7 2v14M3.2 5h1.6M3.2 8h1.6M3.2 11h1.6"/>
  </svg>
</button>
