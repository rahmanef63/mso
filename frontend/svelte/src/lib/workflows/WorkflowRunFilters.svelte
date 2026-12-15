<script lang="ts">
  import type { RunStateFilter } from "./workflow-studio-helpers.ts";

  let { filterQuery, stateFilter, onFilterChange, onStateFilterChange }: {
    filterQuery: string;
    stateFilter: RunStateFilter;
    onFilterChange: (value: string) => void;
    onStateFilterChange: (next: RunStateFilter) => void;
  } = $props();

  const filterId = $props.id();
  const filters: readonly RunStateFilter[] = ["all", "running", "completed", "failed"];
</script>

<div class="wf-runs-toolbar">
  <div class="wf-search-wrap">
    <label class="sr-only" for={filterId}>Filter runs</label>
    <input
      id={filterId}
      type="search"
      value={filterQuery}
      placeholder="Search runs"
      oninput={(e) => onFilterChange((e.currentTarget as HTMLInputElement).value)}
    />
  </div>
  <select class="wf-state-select" aria-label="Filter runs by state" value={stateFilter} onchange={e => onStateFilterChange(e.currentTarget.value as RunStateFilter)}>
    {#each filters as f (f)}
      <option value={f}>{f === "all" ? "All states" : f[0]?.toUpperCase() + f.slice(1)}</option>
    {/each}
  </select>
  <div class="wf-filter-pills" role="group" aria-label="Filter runs by state">
    {#each filters as f (f)}
      <button
        type="button"
        class="wf-pill-btn"
        class:primary={stateFilter === f}
        aria-pressed={stateFilter === f}
        onclick={() => onStateFilterChange(f)}
      >
        {f}
      </button>
    {/each}
  </div>
</div>

<style>
  .wf-state-select { display: none; }
  @container runs (max-width: 37rem) {
    .wf-runs-toolbar .wf-filter-pills { display: none; }
    .wf-runs-toolbar .wf-state-select { display: block; flex: 0 1 auto; min-width: 0; width: auto; font-size: 0.875rem; }
    .wf-runs-toolbar .wf-search-wrap { flex-basis: 7rem; }
  }
  .wf-runs-toolbar { display: flex; gap: 0.5rem; flex-wrap: wrap; align-items: center; }
  .wf-search-wrap { flex: 1 1 12rem; min-width: 0; }
  .wf-search-wrap input { width: 100%; min-width: 0; min-height: var(--ui-control-height); font-size: 0.85rem; }
  .wf-filter-pills { display: flex; gap: 0.3rem; flex-wrap: wrap; }
  .wf-pill-btn { min-height: var(--ui-control-height); padding: 0.2rem 0.55rem; font-size: 0.75rem; border-radius: var(--ui-control-radius); text-transform: capitalize; white-space: nowrap; }
</style>
