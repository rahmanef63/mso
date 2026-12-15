<script lang="ts">
  import type { MemoryGraphDocument } from "./memory-graph-api.ts";

  let { graph }: { graph: MemoryGraphDocument } = $props();
</script>

<div class="mg-counts" aria-label="Memory graph counts">
  <span data-tone="ok">{graph.counts.notes} {graph.counts.notes === 1 ? 'note' : 'notes'}</span>
  <span>{graph.counts.memories} {graph.counts.memories === 1 ? 'memory' : 'memories'}</span>
  <span data-tone={graph.counts.ghosts > 0 ? "warn" : "neutral"}>{graph.counts.ghosts} {graph.counts.ghosts === 1 ? 'ghost' : 'ghosts'}</span>
  <span>{graph.nodes.length} {graph.nodes.length === 1 ? 'node' : 'nodes'}</span>
  <span>{graph.edges.length} {graph.edges.length === 1 ? 'link' : 'links'}</span>
  {#if graph.truncated}<span data-tone="warn">truncated</span>{/if}
  {#if graph.root}<code title="Workspace root">{graph.root}</code>{/if}
</div>

{#if graph.warnings.length > 0}<p class="feedback pending" role="status">{graph.warnings.join(" | ")}</p>{/if}

<style>
  .mg-counts { display: flex; align-items: center; flex-wrap: wrap; column-gap: 0.75rem; row-gap: 0.3rem; margin-block: var(--feature-gap); color: var(--muted); font-size: 0.8125rem; }
  code { overflow-wrap: anywhere; }
  [data-tone="warn"] { color: var(--warn); }
</style>
