<script lang="ts">
  import UtilityIcon from "../shell/UtilityIcon.svelte";
  import type { WorkflowsTab } from "./workflows-api.ts";
  import type { StudioPane } from "./workflow-studio-helpers.ts";

  let { tab, busy, dirty, feedback, mobilePane, loadKind, hasGraph, conflict, canUndo, canRedo, onTab, onPane, onRun, onRefresh, onSave, onDiscard, onUndo, onRedo, onSaveCopy, onLoadLatest }: {
    tab: WorkflowsTab;
    busy: boolean;
    dirty: boolean;
    feedback: { kind: "ok" | "error"; text: string } | null;
    mobilePane: StudioPane;
    loadKind: "loading" | "ready" | "error";
    hasGraph: boolean;
    onTab: (tab: WorkflowsTab) => void;
    onPane: (pane: StudioPane) => void;
    onRun: () => void;
    onRefresh: () => void;
    onSave: () => void;
    onDiscard: () => void;
    conflict: boolean;
    canUndo: boolean;
    canRedo: boolean;
    onUndo: () => void;
    onRedo: () => void;
    onSaveCopy: () => void;
    onLoadLatest: () => void;
  } = $props();
</script>

<header class="feature-header">
  <h2 id="workflows-title">Workflows</h2>
  <div class="actions">
    <div class="wf-tabs" role="group" aria-label="Workflow views">
      <button type="button" disabled={busy || dirty} aria-pressed={tab === "graphs"} onclick={() => onTab("graphs")}>Graphs</button>
      <button type="button" disabled={busy || dirty} aria-pressed={tab === "runs"} onclick={() => onTab("runs")}>Runs</button>
    </div>
    {#if tab === "graphs" && hasGraph}
      <button type="button" class="primary" disabled={busy || dirty} title={dirty ? "Save draft before running" : "Run workflow"} onclick={onRun} aria-label="Run workflow">Run</button>
    {/if}
    <button type="button" class="wf-refresh" aria-label={loadKind === "loading" ? "Loading workflows" : "Refresh workflows"}
      title="Refresh workflows" disabled={loadKind === "loading" || busy || dirty} onclick={onRefresh}>
      <UtilityIcon name="refresh" size={18} />
      <span>{loadKind === "loading" ? "Loading..." : "Refresh"}</span>
    </button>
  </div>
</header>
{#if tab === "graphs" && loadKind === "ready" && (dirty || canUndo || canRedo)}
  <div class="wf-draft-bar" role="region" aria-label={dirty ? "Unsaved workflow draft" : "Workflow edit history"}>
    {#if dirty}<span class="wf-unsaved-pill">Unsaved changes</span>{/if}
    <div class="actions">
      <button type="button" class="wf-bar-btn" aria-disabled={busy || !canUndo} onclick={() => { if (!busy) onUndo(); }}>Undo</button>
      <button type="button" class="wf-bar-btn" aria-disabled={busy || !canRedo} onclick={() => { if (!busy) onRedo(); }}>Redo</button>
      {#if conflict && dirty}
        <button type="button" class="primary wf-bar-btn" disabled={busy} onclick={onSaveCopy}>Save as copy</button>
        <button type="button" class="wf-bar-btn" disabled={busy} onclick={onLoadLatest}>Load latest</button>
      {:else if dirty}
        <button type="button" class="primary wf-bar-btn" disabled={busy} onclick={onSave}>Save changes</button>
        <button type="button" class="wf-bar-btn" disabled={busy} onclick={onDiscard}>Discard</button>
      {/if}
    </div>
  </div>
{/if}
{#if feedback}<p class={`feedback ${feedback.kind}`} role={feedback.kind === "error" ? "alert" : "status"}>{feedback.text}</p>{/if}
{#if tab === "graphs" && loadKind === "ready"}
  <div class="wf-mobile-nav" role="group" aria-label="Studio panes">
    <button type="button" aria-pressed={mobilePane === "library"} class:primary={mobilePane === "library"} onclick={() => onPane("library")}>Library</button>
    <button type="button" aria-label="Inspect graph" aria-pressed={mobilePane === "canvas"} class:primary={mobilePane === "canvas"} onclick={() => onPane("canvas")}>Graph</button>
    <button type="button" aria-pressed={mobilePane === "inspector"} class:primary={mobilePane === "inspector"} onclick={() => onPane("inspector")}>Inspector</button>
  </div>
{/if}
