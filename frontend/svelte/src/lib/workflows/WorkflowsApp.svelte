<script lang="ts">
  import { onMount } from "svelte";
  import { ApiError, readWorkflowRuns, type WorkflowRunSummary, type WorkflowsTab } from "./workflows-api.ts";
  import {
    cloneWorkflowGraphApi, createWorkflowGraphApi, deleteWorkflowGraphApi, deleteWorkflowRunApi,
    readWorkflowGraphDetails, readWorkflowRunDetailApi, retryWorkflowRunApi, runWorkflowGraphApi,
    stopWorkflowRunApi, summaryFromDetail, updateWorkflowGraphApi,
  } from "./workflow-studio-api.ts";
  import { conflictCopy, draftFromDetail, isDraftDirty, moveNodeInDraft, tidyDraftLayout, updateEdgeInDraft, updateNodeInDraft } from "./workflow-draft.ts";
  import { undoShortcut, WorkflowEditor } from "./workflow-editor.svelte.ts";
  import {
    filterGraphDetails, filterRunSummaries, pollLiveRun, runNodeStateMap, workflowInventoryState,
    type RunStateFilter, type StatusFilter, type StudioPane,
  } from "./workflow-studio-helpers.ts";
  import type { WorkflowGraphDetail, WorkflowRunDetail, WorkflowStarterTemplate } from "./workflow-types.ts";
  import WorkflowGraphCanvas from "./WorkflowGraphCanvas.svelte";
  import WorkflowLibraryRail from "./WorkflowLibraryRail.svelte";
  import WorkflowInspectorPanel from "./WorkflowInspectorPanel.svelte";
  import WorkflowStudioToolbar from "./WorkflowStudioToolbar.svelte";
  import WorkflowRunsPanel from "./WorkflowRunsPanel.svelte";
  import { getWindowVisibilityContext } from "../window-visibility.ts";
  import "./WorkflowsApp.css";
  let { onDirtyChange }: { onDirtyChange?: (dirty: boolean) => void } = $props();
  type LoadKind = "loading" | "ready" | "error";
  type Feedback = { kind: "ok" | "error"; text: string };
  let tab = $state<WorkflowsTab>("graphs"), loadKind = $state<LoadKind>("loading");
  let errorMsg = $state(""), feedback = $state<Feedback | null>(null);
  let graphs = $state<WorkflowGraphDetail[]>([]), runs = $state<WorkflowRunSummary[]>([]), totalRuns = $state(0);
  let selectedGraphId = $state<string | null>(null), conflict = $state(false);
  const editor = new WorkflowEditor(), winVisibility = getWindowVisibilityContext();
  let root: HTMLElement;
  let activeRun = $state<WorkflowRunDetail | null>(null), loadingRunDetail = $state(false), busy = $state(false);
  let filterQuery = $state(""), runQuery = $state(""), statusFilter = $state<StatusFilter>("all"), runFilter = $state<RunStateFilter>("all");
  let mobilePane = $state<StudioPane>("canvas");
  let abortCtrl: AbortController | undefined;
  let runDetailRequest: AbortController | undefined;
  const lifecycle = new AbortController();
  let visibleGraphs = $derived(filterGraphDetails(graphs, filterQuery, statusFilter));
  let activeGraph = $derived(graphs.find((g) => g.id === selectedGraphId) ?? visibleGraphs[0] ?? null);
  let visibleRuns = $derived(filterRunSummaries(runs, runQuery, runFilter));
  let dirty = $derived(isDraftDirty(activeGraph, editor.draft));
  $effect(() => onDirtyChange?.(dirty));
  let runningId = $derived(activeRun?.state === "running" ? activeRun.id : null);
  let canvasSummary = $derived(activeGraph && editor.draft ? {
    ...summaryFromDetail(activeGraph), name: editor.draft.name, status: editor.draft.status, nodeCount: editor.draft.nodes.length, edgeCount: editor.draft.edges.length,
  } : null);
  let stateTag = $derived(loadKind !== "ready" ? loadKind : tab === "graphs"
    ? workflowInventoryState(graphs.length, visibleGraphs.length) : workflowInventoryState(runs.length, visibleRuns.length));
  function syncDraft(target: WorkflowGraphDetail | null) {
    editor.open(target); conflict = false;
  }
  function selectGraph(id: string | null) {
    const found = graphs.find((g) => g.id === id) ?? null;
    selectedGraphId = found?.id ?? null; syncDraft(found); mobilePane = "canvas";
  }
  async function loadTab(nextTab: WorkflowsTab) {
    if (dirty) return;
    if (nextTab !== tab) { runDetailRequest?.abort(); loadingRunDetail = false; }
    tab = nextTab; abortCtrl?.abort(); const ctrl = (abortCtrl = new AbortController());
    loadKind = "loading"; errorMsg = "";
    try {
      if (nextTab === "graphs") {
        const list = await readWorkflowGraphDetails(ctrl.signal);
        if (ctrl.signal.aborted) return;
        graphs = list;
        const keep = list.find((g) => g.id === selectedGraphId) ?? list[0] ?? null;
        selectedGraphId = keep?.id ?? null; syncDraft(keep);
      } else {
        const page = await readWorkflowRuns(ctrl.signal);
        if (ctrl.signal.aborted) return;
        runs = page.runs; totalRuns = page.total;
      }
      loadKind = "ready";
    } catch (err) {
      if (!ctrl.signal.aborted) {
        loadKind = "error";
        errorMsg = err instanceof ApiError ? err.message : "Could not load workflows. Check the backend and retry.";
      }
    }
  }
  async function runAction(fn: (signal: AbortSignal) => Promise<void>, okText?: string) {
    if (busy) return;
    busy = true; feedback = null;
    runDetailRequest?.abort(); loadingRunDetail = false;
    try { await fn(lifecycle.signal); if (okText) feedback = { kind: "ok", text: okText }; }
    catch (err) {
      if (!lifecycle.signal.aborted) feedback = { kind: "error", text: err instanceof ApiError ? err.message : "Workflow action failed." };
    }
    finally { busy = false; }
  }
  function createFromTemplate(tpl: WorkflowStarterTemplate) {
    void runAction(async (sig) => {
      const created = await createWorkflowGraphApi(tpl.build(), sig);
      graphs = [created, ...graphs]; selectGraph(created.id);
    }, `Created "${tpl.title}".`);
  }
  function saveDraft() {
    const draft = editor.draft;
    if (!activeGraph || !draft) return;
    void runAction(async (sig) => {
      const saved = await updateWorkflowGraphApi(activeGraph.id, activeGraph.revision, draft, sig).catch((err) => {
        if (!(err instanceof ApiError) || err.status !== 409) throw err;
        conflict = true;
        throw new ApiError("This workflow changed on the host after you opened it. Save your edits as a copy, or load the latest version and drop them.", 409);
      });
      graphs = graphs.map((g) => (g.id === saved.id ? saved : g));
      editor.saved(saved); conflict = false;
    }, "Workflow changes saved.");
  }
  function saveCopy() {
    const draft = editor.draft;
    if (!draft) return;
    void runAction(async (sig) => {
      const copy = await createWorkflowGraphApi(conflictCopy(draft), sig);
      selectedGraphId = copy.id; graphs = [copy, ...graphs]; syncDraft(copy);
      await loadTab("graphs");
    }, "Saved your edits as a separate draft.");
  }
  function loadLatest() { syncDraft(activeGraph); feedback = null; refresh(); }
  function duplicateGraph(g: WorkflowGraphDetail) {
    void runAction(async (sig) => {
      const copy = await cloneWorkflowGraphApi(g.id, sig);
      graphs = [copy, ...graphs]; selectGraph(copy.id);
    }, `Duplicated "${g.name}".`);
  }
  function deleteGraph(g: WorkflowGraphDetail) {
    void runAction(async (sig) => {
      await deleteWorkflowGraphApi(g.id, g.revision, sig);
      graphs = graphs.filter((item) => item.id !== g.id);
      if (selectedGraphId === g.id) selectGraph(graphs[0]?.id ?? null);
    }, `Deleted "${g.name}".`);
  }
  function triggerRun() {
    if (!activeGraph) return;
    void runAction(async (sig) => {
      activeRun = await runWorkflowGraphApi(activeGraph.id, activeGraph.revision, {}, sig);
    }, `Started run for "${activeGraph.name}".`);
  }
  async function inspectRun(runId: string, live = false) {
    runDetailRequest?.abort();
    const request = runDetailRequest = new AbortController();
    if (!live) { loadingRunDetail = true; activeRun = null; feedback = null; }
    try {
      const detail = await readWorkflowRunDetailApi(runId, request.signal);
      if (!request.signal.aborted) activeRun = detail;
    } catch (err) {
      if (!live && !request.signal.aborted) feedback = { kind: "error", text: err instanceof ApiError ? err.message : "Could not load run detail." };
    } finally {
      if (!request.signal.aborted) loadingRunDetail = false;
    }
  }
  function onConnect(src: string, tgt: string, handle?: string) {
    const refused = editor.connect(src, tgt, handle);
    feedback = refused ? { kind: "error", text: refused } : null;
  }
  function onKeydown(ev: KeyboardEvent) {
    if (!busy && tab === "graphs" && root?.contains(document.activeElement)) undoShortcut(ev, editor);
  }
  const onStopRun = (id: string) => void runAction(async (sig) => { activeRun = await stopWorkflowRunApi(id, sig); await loadTab("runs"); }, "Stop requested.");
  const onRetryRun = (id: string) => void runAction(async (sig) => { activeRun = await retryWorkflowRunApi(id, sig); await loadTab("runs"); }, "Retry started.");
  const onDeleteRun = (id: string) => void runAction(async (sig) => { await deleteWorkflowRunApi(id, sig); activeRun = null; await loadTab("runs"); }, "Run receipt deleted.");
  export function refresh() { void loadTab(tab); }
  $effect(() => {
    const id = runningId;
    if (id) return pollLiveRun(() => winVisibility?.isWindowVisible() ?? true, () => { if (!busy) void inspectRun(id, true); });
  });
  onMount(() => {
    void loadTab("graphs");
    return () => { abortCtrl?.abort(); runDetailRequest?.abort(); lifecycle.abort(); };
  });
</script>
<svelte:window onkeydown={onKeydown} onbeforeunload={(ev) => { if (dirty) ev.preventDefault(); }} />
<section bind:this={root} tabindex="-1" aria-labelledby="workflows-title" aria-busy={loadKind === "loading"} data-workflows-state={stateTag} data-workflows-tab={tab}>
  <WorkflowStudioToolbar {tab} {busy} {dirty} {feedback} {mobilePane} {loadKind} {conflict} hasGraph={Boolean(activeGraph)}
    canUndo={editor.canUndo} canRedo={editor.canRedo} onUndo={() => editor.undo()} onRedo={() => editor.redo()} onSaveCopy={saveCopy} onLoadLatest={loadLatest}
    onTab={loadTab} onPane={value => mobilePane = value} onRun={triggerRun} onRefresh={refresh}
    onSave={saveDraft} onDiscard={() => { if (activeGraph) editor.edit(() => draftFromDetail(activeGraph)); }} />
  <div class="wf-body">
    {#if loadKind === "loading"}<p>Loading {tab === "graphs" ? "workflow graphs" : "recent workflow runs"}...</p>
    {:else if loadKind === "error"}<p class="feedback error" role="alert">{errorMsg}</p>
    {:else if tab === "graphs"}
      <div class="wf-studio" data-mobile-pane={mobilePane} inert={busy}>
        <div class="wf-pane-lib">
          <WorkflowLibraryRail graphs={visibleGraphs} totalCount={graphs.length} activeId={activeGraph?.id ?? null} {filterQuery} {statusFilter} busy={busy || dirty}
            onFilterChange={(v) => { filterQuery = v; }} onStatusChange={(s) => { statusFilter = s; }}
            onSelect={selectGraph} onCreateFromTemplate={createFromTemplate} onDuplicate={duplicateGraph} onDelete={deleteGraph} />
        </div>
        <div class="wf-pane-canvas">
          {#if canvasSummary && editor.draft}
            <WorkflowGraphCanvas graph={canvasSummary} nodes={editor.draft.nodes} edges={editor.draft.edges} selectedNodeId={editor.nodeId} selectedEdgeId={editor.edgeId}
              runNodeStates={runNodeStateMap(activeRun, activeGraph?.id ?? null)}
              onSelectNode={(id) => editor.select(id, null)} onSelectEdge={(id) => editor.select(null, id)}
              onMoveNode={(id, x, y) => editor.edit((d) => moveNodeInDraft(d, id, x, y), `move:${id}`)} {onConnect}
              onDeleteSelection={() => editor.removeSelection(root)} onTidy={() => editor.edit(tidyDraftLayout)} />
          {:else}<p class="wf-empty">Select a workflow from the library or create one from a starter template.</p>{/if}
        </div>
        <div class="wf-pane-insp">
          <WorkflowInspectorPanel draft={editor.draft} selectedNode={editor.node} selectedEdge={editor.edge}
            onAddNode={(item) => editor.addNode(item)} onSelectNode={(id) => editor.select(id, null)}
            onUpdateNode={(id, p) => editor.edit((d) => updateNodeInDraft(d, id, p), `node:${id}`)} onDeleteNode={(id) => editor.removeNode(id)}
            onUpdateEdge={(id, p) => editor.edit((d) => updateEdgeInDraft(d, id, p), `edge:${id}`)} onDeleteEdge={(id) => editor.removeEdge(id)}
            onUpdateDraftMeta={(p) => editor.edit((d) => ({ ...d, ...p }), "meta")} />
        </div>
      </div>
    {:else}
      <WorkflowRunsPanel runs={visibleRuns} {totalRuns} filterQuery={runQuery} stateFilter={runFilter} selectedRun={activeRun} loadingDetail={loadingRunDetail} {busy}
        onFilterChange={(v) => { runQuery = v; }} onStateFilterChange={(s) => { runFilter = s; }}
        onInspectRun={inspectRun} {onStopRun} {onRetryRun} {onDeleteRun} />
    {/if}
  </div>
</section>

