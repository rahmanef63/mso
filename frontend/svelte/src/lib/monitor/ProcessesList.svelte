<script lang="ts">
  import NoMatches from "../shell/NoMatches.svelte";
  import "./ProcessesList.css";
  import "./ProcessesList.apple.css";
  import { onMount } from "svelte";
  import { createVisibilityPoller, getWindowVisibilityContext } from "../window-visibility.ts";
  import { createProcessesController, type Process, type ProcessesState } from "./processes-api";
  import {
    defaultDirection,
    matchesProcess,
    sortProcesses,
    summarize,
    type ProcessSortKey,
    type SortDirection,
  } from "./process-view";

  const INTERVAL_MS = 5_000;
  const DETAIL_ROWS = 6;
  const winVisibility = getWindowVisibilityContext();

  let view = $state<ProcessesState>({ kind: "loading" });
  let filterQuery = $state("");
  let sortBy = $state<ProcessSortKey>("cpu");
  let direction = $state<SortDirection>("desc");
  let autoRefresh = $state(true);
  let selectedPid = $state<number | null>(null);
  let refreshing = $state(false);
  let controller: ReturnType<typeof createProcessesController> | undefined;
  let windowVisible = $derived(winVisibility ? winVisibility.isWindowVisible() : true);

  let hasSummary = $derived(view.kind === "ready" && view.processes.length > 0);
  let summary = $derived.by(() => summarize(view.kind === "ready" ? view.processes : []));
  let visibleProcesses = $derived.by<Process[]>(() => {
    if (view.kind !== "ready") return [];
    return sortProcesses(view.processes.filter((proc) => matchesProcess(proc, filterQuery)), sortBy, direction);
  });

  let stateTag = $derived.by(() => {
    if (view.kind !== "ready") return view.kind;
    if (view.processes.length === 0) return "empty";
    return visibleProcesses.length === 0 ? "no-filter-matches" : "ready";
  });

  export async function refresh() {
    if (!controller || refreshing) return;
    refreshing = true;
    try {
      await controller.refresh({ keepVisible: view.kind === "ready" });
    } finally {
      refreshing = false;
    }
  }

  function applySort(key: ProcessSortKey) {
    if (sortBy === key) direction = direction === "asc" ? "desc" : "asc";
    else { sortBy = key; direction = defaultDirection(key); }
  }

  function ariaSort(key: ProcessSortKey): "ascending" | "descending" | "none" {
    if (sortBy !== key) return "none";
    return direction === "asc" ? "ascending" : "descending";
  }

  function toggleAutoRefresh() {
    autoRefresh = !autoRefresh;
    if (autoRefresh && windowVisible) void refresh();
  }

  onMount(() => {
    controller = createProcessesController((next) => {
      view = next;
      if (next.kind === "ready" && !next.processes.some(process => process.pid === selectedPid)) selectedPid = null;
    });
    void refresh();
    return () => {
      controller?.dispose();
    };
  });

  $effect(() => {
    if (!autoRefresh || !windowVisible) return;
    const poller = createVisibilityPoller({
      intervalMs: INTERVAL_MS,
      onTick: () => { void refresh(); },
      isWindowVisible: () => windowVisible,
      tickOnResume: true,
    });
    poller.start();
    return () => poller.stop();
  });
</script>

<section aria-labelledby="processes-title" aria-busy={refreshing} data-processes-state={stateTag}
  data-window-layout={hasSummary ? "panel" : undefined}>
  <header class="feature-header">
    <h2 id="processes-title" class="app-title">Processes</h2>
    <label class="cmd-search">
      <span class="sr-only" id="process-filter-label">Search processes</span>
      <input id="process-filter" type="search" bind:value={filterQuery} aria-labelledby="process-filter-label" placeholder="Search processes" />
    </label>
    <div class="head-actions">
      <label class="auto-toggle">
        <input type="checkbox" checked={autoRefresh} onchange={toggleAutoRefresh} />
        Auto refresh
      </label>
      <button type="button" aria-disabled={refreshing} onclick={refresh}>
        {view.kind === "loading" ? "Loading..." : "Refresh"}
      </button>
    </div>
  </header>

  {#if hasSummary}
    <dl class="process-kpis">
      <div><dt>Processes</dt><dd>{summary.total}</dd></div>
      <div><dt>Top CPU</dt><dd>{summary.topCpu ? `${summary.topCpu.name} ${summary.topCpu.cpu.toFixed(1)}%` : "n/a"}</dd></div>
      <div><dt>Total RSS</dt><dd>{(summary.totalRssMiB / 1024).toFixed(2)} GiB</dd></div>
    </dl>
  {/if}

  <div>
    {#if view.kind === "loading"}
      <p role="status">Loading host processes...</p>
    {:else if view.kind === "error"}
      <p class="feedback error" role="alert">{view.message}</p>
    {:else if view.processes.length === 0}
      <p>No active processes reported by the host.</p>
    {:else if visibleProcesses.length === 0}
      <NoMatches message={`No processes match "${filterQuery.trim()}".`} reset={() => { filterQuery = ""; }} />
    {:else}
      <div class="sort-options">
        <label>Sort by
          <select value={sortBy} onchange={(event) => applySort(event.currentTarget.value as ProcessSortKey)}>
            <option value="name">Name</option><option value="cpu">CPU</option>
            <option value="mem">Memory</option><option value="pid">PID</option>
          </select>
        </label>
        <button type="button" onclick={() => applySort(sortBy)}>{direction === "asc" ? "Ascending" : "Descending"}</button>
      </div>
      <div class="process-scroll" role="region" aria-label="Process inventory" tabindex="-1">
        <table class="process-table">
          <thead>
            <tr>
              <th scope="col" aria-sort={ariaSort("name")}>
                <button type="button" class="th-sort" onclick={() => applySort("name")}>Name</button>
              </th>
              <th scope="col" class="num" aria-sort={ariaSort("cpu")}>
                <button type="button" class="th-sort" onclick={() => applySort("cpu")}>CPU</button>
              </th>
              <th scope="col" class="num" aria-sort={ariaSort("mem")}>
                <button type="button" class="th-sort" onclick={() => applySort("mem")}>Memory</button>
              </th>
              <th scope="col" class="num" aria-sort={ariaSort("pid")}>
                <button type="button" class="th-sort" onclick={() => applySort("pid")}>PID</button>
              </th>
              <th scope="col">Status</th>
              <th scope="col" class="num">Detail</th>
            </tr>
          </thead>
          <tbody>
            {#each visibleProcesses as proc (proc.pid)}
              <tr data-selected={selectedPid === proc.pid}>
                <td class="proc-name" title={proc.name}>{proc.name}</td>
                <td class="num usage cpu" class:cpu-hot={proc.cpu > 50}
                  style:--usage={Math.min(100, Math.max(0, proc.cpu)) + "%"}>{proc.cpu.toFixed(1)}%</td>
                <td class="num usage mem" style:--usage={100 * proc.mem / (summary.totalRssMiB || 1) + "%"}
                  title="Share of total process RSS">{proc.mem.toFixed(0)} MiB</td>
                <td class="num pid"><code>{proc.pid}</code></td>
                <td class="state"><span class="status-pill">{proc.status || "-"}</span></td>
                <td class="num">
                  <button
                    type="button"
                    class="detail-btn"
                    aria-label="Details for {proc.name}"
                    aria-expanded={selectedPid === proc.pid}
                    onclick={() => { selectedPid = selectedPid === proc.pid ? null : proc.pid; }}
                  >{selectedPid === proc.pid ? "Hide" : "Details"}</button>
                </td>
              </tr>
              {#if selectedPid === proc.pid}
                <tr class="detail-row">
                  <td colspan={DETAIL_ROWS}>
                    <div class="drawer" role="region" aria-label="Process detail">
                      <p><strong>{proc.name}</strong> · PID {proc.pid}</p>
                      <p>Status {proc.status || "unknown"} · CPU {proc.cpu.toFixed(2)}% · RSS {proc.mem.toFixed(0)} MiB</p>
                      <p class="drawer-note">Use Terminal to inspect the full command line.</p>
                    </div>
                  </td>
                </tr>
              {/if}
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </div>
</section>
