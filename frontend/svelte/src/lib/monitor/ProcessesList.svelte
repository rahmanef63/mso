<script lang="ts">
  import "./ProcessesList.css";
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
  let selected = $state<Process | null>(null);
  let controller: ReturnType<typeof createProcessesController> | undefined;
  let windowVisible = $derived(winVisibility ? winVisibility.isWindowVisible() : true);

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

  export function refresh() {
    void controller?.refresh();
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
    if (autoRefresh && windowVisible) void controller?.refresh();
  }

  onMount(() => {
    controller = createProcessesController((next) => { view = next; });
    void controller.refresh();
    return () => {
      controller?.dispose();
    };
  });

  $effect(() => {
    if (!autoRefresh || !windowVisible) return;
    const poller = createVisibilityPoller({
      intervalMs: INTERVAL_MS,
      onTick: () => { void controller?.refresh(); },
      isWindowVisible: () => windowVisible,
      tickOnResume: true,
    });
    poller.start();
    return () => poller.stop();
  });
</script>

<section aria-labelledby="processes-title" aria-busy={view.kind === "loading"} data-processes-state={stateTag}>
  <header class="feature-header">
    <h2 id="processes-title">Processes</h2>
    <div class="head-actions">
      <label class="auto-toggle">
        <input type="checkbox" checked={autoRefresh} onchange={toggleAutoRefresh} />
        Auto refresh
      </label>
      <button disabled={view.kind === "loading"} onclick={() => void controller?.refresh()}>
        {view.kind === "loading" ? "Loading..." : "Refresh processes"}
      </button>
    </div>
  </header>

  <div class="process-controls">
    <div class="control-field filter-field">
      <label for="process-filter">Search processes</label>
      <input id="process-filter" type="search" bind:value={filterQuery} placeholder="PID, name, status, or command" />
    </div>
    <div class="control-field sort-field">
      <label for="process-sort">Sort by</label>
      <select id="process-sort" value={sortBy} onchange={(event) => applySort(event.currentTarget.value as ProcessSortKey)}>
        <option value="cpu">CPU</option>
        <option value="mem">Memory</option>
        <option value="pid">PID</option>
        <option value="name">Name</option>
      </select>
    </div>
    <button class="direction" type="button" onclick={() => { direction = direction === "asc" ? "desc" : "asc"; }}>
      {direction === "asc" ? "Ascending" : "Descending"}
    </button>
  </div>

  {#if view.kind === "ready" && view.processes.length > 0}
    <dl class="process-kpis">
      <div><dt>Total processes</dt><dd>{summary.total}</dd></div>
      <div><dt>Top CPU</dt><dd>{summary.topCpu ? `${summary.topCpu.name} ${summary.topCpu.cpu.toFixed(1)}%` : "n/a"}</dd></div>
      <div><dt>Total RSS</dt><dd>{(summary.totalRssMiB / 1024).toFixed(2)} GiB</dd></div>
    </dl>
  {/if}

  <div role="status" aria-live="polite">
    {#if view.kind === "loading"}
      <p>Loading host processes...</p>
    {:else if view.kind === "error"}
      <p class="feedback error" role="alert">{view.message}</p>
    {:else if view.processes.length === 0}
      <p>No active processes reported by the host.</p>
    {:else if visibleProcesses.length === 0}
      <p>No processes match "{filterQuery.trim()}".</p>
    {:else}
      <div class="process-scroll" role="region" aria-label="Process inventory" tabindex="-1">
        <table class="process-table">
          <thead>
            <tr>
              <th scope="col" class="num" aria-sort={ariaSort("pid")}>
                <button type="button" class="th-sort" onclick={() => applySort("pid")}>PID</button>
              </th>
              <th scope="col" aria-sort={ariaSort("name")}>
                <button type="button" class="th-sort" onclick={() => applySort("name")}>Process</button>
              </th>
              <th scope="col">Status</th>
              <th scope="col" class="num" aria-sort={ariaSort("cpu")}>
                <button type="button" class="th-sort" onclick={() => applySort("cpu")}>CPU%</button>
              </th>
              <th scope="col" class="num" aria-sort={ariaSort("mem")}>
                <button type="button" class="th-sort" onclick={() => applySort("mem")}>Mem</button>
              </th>
              <th scope="col" class="num">Detail</th>
            </tr>
          </thead>
          <tbody>
            {#each visibleProcesses as proc (proc.pid)}
              <tr data-selected={selected?.pid === proc.pid}>
                <td class="num"><code>{proc.pid}</code></td>
                <td class="proc-name" title={proc.name}>{proc.name}</td>
                <td><span class="status-pill">{proc.status || "-"}</span></td>
                <td class="num" class:cpu-hot={proc.cpu > 50}>{proc.cpu.toFixed(1)}%</td>
                <td class="num">{proc.mem.toFixed(0)} MiB</td>
                <td class="num">
                  <button
                    type="button"
                    class="detail-btn"
                    aria-label="Process detail for {proc.name}"
                    aria-expanded={selected?.pid === proc.pid}
                    onclick={() => { selected = selected?.pid === proc.pid ? null : proc; }}
                  >{selected?.pid === proc.pid ? "Hide" : "Show"}</button>
                </td>
              </tr>
              {#if selected?.pid === proc.pid}
                <tr class="detail-row">
                  <td colspan={DETAIL_ROWS}>
                    <div class="drawer" role="region" aria-label="Process detail">
                      <p><strong>{proc.name}</strong> · PID {proc.pid}</p>
                      <p>Status {proc.status || "unknown"} · CPU {proc.cpu.toFixed(2)}% · RSS {proc.mem.toFixed(0)} MiB</p>
                      <p class="drawer-note">Host inventory exposes the executable name, not full argv. Inspect the process in Terminal for its command line.</p>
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
