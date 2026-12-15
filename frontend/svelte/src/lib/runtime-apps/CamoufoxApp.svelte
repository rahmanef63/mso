<script lang="ts">
  import { onMount } from "svelte";
  import {
    ApiError, readCamoufoxSession, readCamoufoxStatus, safeViewerHref, setCamoufoxPower,
    viewerEmbedSrc, type CamoufoxPowerAction, type CamoufoxSession, type CamoufoxStatus,
  } from "./runtime-apps-api.ts";
  import CamoufoxViewer from "./CamoufoxViewer.svelte";

  type CamoufoxView =
    | { kind: "loading" }
    | { kind: "ready"; status: CamoufoxStatus; session: CamoufoxSession | null; sessionNote: string | null }
    | { kind: "error"; message: string };

  let { role = null }: { role?: "viewer" | "operator" | "owner" | null } = $props();

  let view = $state<CamoufoxView>({ kind: "loading" });
  let busy = $state(false);
  let confirmStop = $state(false);
  let frameTick = $state(0);
  let frameError = $state<string | null>(null);
  let notice = $state<string | null>(null);
  let actionError = $state<string | null>(null);
  let activeController: AbortController | undefined;
  let generation = 0;

  let canControl = $derived(role === "operator" || role === "owner");
  let viewerHref = $derived.by<string | null>(() =>
    view.kind === "ready" && view.session
      ? safeViewerHref(view.session.viewerOrigin, view.session.viewerPathPrefix)
      : null);
  let embedSrc = $derived(viewerEmbedSrc(viewerHref));

  async function loadCamoufox() {
    const run = ++generation;
    activeController?.abort();
    const ctrl = (activeController = new AbortController());
    view = { kind: "loading" };
    confirmStop = false;
    actionError = null;
    frameError = null;
    try {
      const status = await readCamoufoxStatus(ctrl.signal);
      let session: CamoufoxSession | null = null;
      let sessionNote: string | null = null;
      if (canControl) {
        try {
          session = await readCamoufoxSession(ctrl.signal);
        } catch (err) {
          if (ctrl.signal.aborted) return;
          sessionNote = err instanceof ApiError ? err.message : "Viewer session details are unavailable on this host.";
        }
      }
      if (run === generation && !ctrl.signal.aborted) view = { kind: "ready", status, session, sessionNote };
    } catch (err) {
      if (run === generation && !ctrl.signal.aborted) {
        view = { kind: "error", message: err instanceof ApiError ? err.message : "Could not load Camoufox browser status." };
      }
    }
  }

  async function handlePower(action: CamoufoxPowerAction) {
    if (!canControl || busy) return;
    busy = true;
    confirmStop = false;
    notice = null;
    actionError = null;
    try {
      const nextStatus = await setCamoufoxPower(action, new AbortController().signal);
      notice = action === "start" ? "Camoufox display started." : "Camoufox display stopped.";
      if (view.kind === "ready") view = { ...view, status: nextStatus };
      await loadCamoufox();
    } catch (err) {
      actionError = err instanceof ApiError ? err.message : `Could not ${action} Camoufox display.`;
    } finally {
      busy = false;
    }
  }

  function reloadFrame() {
    frameError = null;
    frameTick += 1;
  }

  export function refresh() { void loadCamoufox(); }

  onMount(() => {
    void loadCamoufox();
    return () => {
      generation++;
      activeController?.abort();
    };
  });
</script>

<section class="ob-browser" aria-labelledby="camoufox-title" aria-busy={view.kind === "loading" || busy} data-camoufox-state={view.kind}>
  <header class="feature-header">
    <div class="ob-summary">
      <h2 id="camoufox-title" class="app-title">Camoufox Browser</h2>
      {#if view.kind === "ready"}
        <strong role="status">{view.status.bus === "unavailable" ? "Service unavailable" : view.status.installed === false
          ? "Browser unavailable" : view.status.running ? "Running" : "Stopped"}</strong>
      {/if}
    </div>
    <div class="actions" role="group" aria-label="Browser controls">
      <button type="button" class="ob-icon" disabled={view.kind === "loading" || busy} onclick={refresh}>
        {view.kind === "loading" ? "Loading..." : "Refresh"}
      </button>
      {#if canControl && view.kind === "ready" && view.status.installed !== false && view.status.bus !== "unavailable"}
        {#if view.status.running}
          {#if confirmStop}
            <button type="button" class="ob-icon danger" disabled={busy} onclick={() => void handlePower("stop")}>Confirm stop</button>
            <button type="button" class="ob-icon" disabled={busy} onclick={() => { confirmStop = false; }}>Cancel</button>
          {:else}
            <button type="button" class="ob-icon" disabled={busy} onclick={() => { confirmStop = true; }}>Stop</button>
          {/if}
        {:else}
          <button type="button" class="primary" disabled={busy} onclick={() => void handlePower("start")}>
            {busy ? "Starting..." : "Start"}
          </button>
        {/if}
      {/if}
    </div>
  </header>

  <div class="ob-stage" role="status" aria-live="polite">
    {#if view.kind === "loading"}
      <p>Loading Camoufox browser service status...</p>
    {:else if view.kind === "error"}
      <p class="feedback error" role="alert">{view.message}</p>
    {:else}
      {#if notice}<p class="feedback ok">{notice}</p>{/if}
      {#if actionError}<p class="feedback error" role="alert">{actionError}</p>{/if}
      {#if view.status.bus === "unavailable"}
        <p class="feedback pending" role="status">{view.status.detail || "The user service bus is unreachable."}</p>
      {:else if view.status.detail}
        <p class="cf-detail">{view.status.detail}</p>
      {/if}
      <CamoufoxViewer
        status={view.status}
        session={view.session}
        sessionNote={view.sessionNote}
        {viewerHref} {embedSrc} {canControl} {frameTick} {frameError}
        onReload={reloadFrame}
        onFrameError={(message) => { frameError = message || null; }}
      />
    {/if}
  </div>
</section>

<style>
  .ob-browser { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--feature-gap); }
  .feature-header { margin: var(--feature-gap) var(--feature-padding) 0; }
  .ob-summary { display: flex; gap: .5rem; flex-wrap: wrap; }
  .ob-stage { min-width: 0; padding-inline: var(--feature-padding); }
  .cf-detail { margin: 0; font-size: .875em; color: var(--muted); overflow-wrap: anywhere; }
</style>
