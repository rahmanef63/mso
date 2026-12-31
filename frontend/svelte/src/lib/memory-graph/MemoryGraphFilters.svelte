<script lang="ts">
  import type { MemoryNodeKind } from "./memory-graph-api.ts";
  import { groupColor } from "./memory-graph-layout.ts";

  let expanded = $state(false);
  let {
    query, kind, kinds, showGhosts, showTags, showOrphans, focusMode, depth, groups, hiddenGroups,
    onquery, onkind, ontoggles, ondepth, ontoggle, onreset,
  }: {
    query: string;
    kind: "all" | MemoryNodeKind;
    kinds: MemoryNodeKind[];
    showGhosts: boolean;
    showTags: boolean;
    showOrphans: boolean;
    focusMode: boolean;
    depth: number;
    groups: string[];
    hiddenGroups: string[];
    onquery: (value: string) => void;
    onkind: (value: "all" | MemoryNodeKind) => void;
    ontoggles: (next: { ghosts?: boolean; tags?: boolean; orphans?: boolean; focus?: boolean }) => void;
    ondepth: (value: number) => void;
    ontoggle: (group: string) => void;
    onreset: () => void;
  } = $props();
  const count = $derived([kind !== "all", !showGhosts, !showTags, !showOrphans, focusMode].filter(Boolean).length + hiddenGroups.length);
</script>

<div class="mg-controls">
  <div class="field mg-search">
    <label class="sr-only" for="mg-search">Search nodes</label>
    <input
      id="mg-search"
      type="search"
      value={query}
      placeholder="Search nodes"
      oninput={(event) => onquery(event.currentTarget.value)}
    />
  </div>
  <button type="button" class="mg-expand" aria-expanded={expanded} onclick={() => { expanded = !expanded; }}>Filters{count ? ` (${count})` : ""}</button>
  <div class="field mg-kind" class:expanded>
    <label for="mg-kind">Kind</label>
    <select id="mg-kind" value={kind} onchange={(event) => onkind(event.currentTarget.value as "all" | MemoryNodeKind)}>
      <option value="all">All kinds</option>
      {#each kinds as value (value)}<option value={value}>{value}</option>{/each}
    </select>
  </div>
</div>

<div class="mg-filters" class:expanded role="group" aria-label="Graph filters">
  <label class="mg-toggle"><input type="checkbox" checked={showGhosts} onchange={() => ontoggles({ ghosts: !showGhosts })} /> Ghosts</label>
  <label class="mg-toggle"><input type="checkbox" checked={showTags} onchange={() => ontoggles({ tags: !showTags })} /> Tags</label>
  <label class="mg-toggle"><input type="checkbox" checked={showOrphans} onchange={() => ontoggles({ orphans: !showOrphans })} /> Orphans</label>
  <label class="mg-toggle"><input type="checkbox" checked={focusMode} onchange={() => ontoggles({ focus: !focusMode })} /> Focus neighbourhood</label>
  {#if focusMode}
    <label class="mg-toggle mg-depth">
      Hops
      <input type="number" min="1" max="4" value={depth} aria-label="Neighbourhood hops" oninput={(event) => ondepth(Number(event.currentTarget.value) || 1)} />
    </label>
  {/if}
  <button type="button" onclick={onreset}>Reset filters</button>
</div>

{#if groups.length > 0}
  <div class="mg-groups" class:expanded role="group" aria-label="Group visibility">
    {#each groups as group (group)}
      {@const hidden = hiddenGroups.includes(group)}
      <button
        type="button"
        class="mg-group-pill"
        aria-pressed={!hidden}
        style={`border-color: ${groupColor(group, groups)}`}
        onclick={() => ontoggle(group)}
      >{group}</button>
    {/each}
  </div>
{/if}

<style>
  .mg-controls { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--feature-gap, 0.75rem); margin: 0.75rem 0 0.5rem; align-items: start; }
  .mg-search, .mg-kind { display: flex; flex-direction: column; align-items: stretch; gap: 0.375rem; min-width: 0; }
  .mg-kind label, .mg-search input, .mg-kind select { position: static; margin: 0; }
  .mg-search input, .mg-kind select { width: 100%; min-width: 0; max-width: 100%; }
  .mg-kind { grid-column: 1 / -1; }
  .mg-kind:not(.expanded), .mg-filters:not(.expanded), .mg-groups:not(.expanded) { display: none; }
  .mg-filters, .mg-groups { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; margin-bottom: 0.5rem; }
  .mg-toggle { display: inline-flex; align-items: center; gap: 0.375rem; font-size: 0.8125rem; color: var(--muted); min-height: var(--ui-control-height); }
  .mg-toggle input[type="checkbox"] { min-height: 0; padding: 0; width: 1rem; height: 1rem; }
  .mg-depth input { width: 3.5rem; min-height: var(--ui-control-height); padding: 0.1rem 0.375rem; }
  .mg-group-pill { border-radius: 999px; font-size: 0.75rem; padding: 0.125rem 0.625rem; min-height: var(--ui-control-height); color: var(--muted); }
  .mg-group-pill[aria-pressed="true"] { color: var(--text); font-weight: 600; }
  .mg-group-pill[aria-pressed="false"] { opacity: 0.5; text-decoration: line-through; }
  .mg-search input, .mg-kind select, .mg-depth input {
    transition: border-color var(--dur-fast) var(--ease-standard), background-color var(--dur-fast) var(--ease-standard);
  }
  .mg-toggle { transition: color var(--dur-fast) var(--ease-standard); }
  .mg-toggle:hover { color: var(--text); }
  .mg-expand, .mg-filters button, .mg-group-pill {
    transition: background-color var(--dur-fast) var(--ease-standard), border-color var(--dur-fast) var(--ease-standard), color var(--dur-fast) var(--ease-standard), opacity var(--dur-fast) var(--ease-standard);
  }
  .mg-expand:hover:not(:disabled), .mg-filters button:hover:not(:disabled), .mg-group-pill:hover:not(:disabled) { background: var(--fill); }
  .mg-search input:focus-visible, .mg-kind select:focus-visible, .mg-depth input:focus-visible,
  .mg-toggle input:focus-visible, .mg-expand:focus-visible, .mg-filters button:focus-visible, .mg-group-pill:focus-visible {
    outline: var(--focus-width) solid var(--accent);
    outline-offset: var(--focus-inset);
  }
</style>
