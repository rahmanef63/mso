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
  let showPassword = $state(false);
  let frameTick = $state(0);
  let frameError = $state<string | null>(null);
  let notice = $state<string | null>(null);
  let actionError = $state<string | null>(null);
  let activeController: AbortController | undefined;
  let generation = 0;
  let hideTimer: ReturnType<typeof setTimeout> | undefined;

  let canControl = $derived(role === "operator" || role === "owner");
  let viewerHref = $derived.by<string | null>(() =>
    view.kind === "ready" && view.session
      ? safeViewerHref(view.session.viewerOrigin, view.session.viewerPathPrefix)
      : null);
  let embedSrc = $derived(viewerEmbedSrc(viewerHref));

  function revealPassword() {
    showPassword = !showPassword;
    if (hideTimer) clearTimeout(hideTimer);
    if (showPassword) hideTimer = setTimeout(() => { showPassword = false; }, 12_000);
  }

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
      if (hideTimer) clearTimeout(hideTimer);
    };
  });
</script>

<section class="ob-browser" aria-labelledby="camoufox-title" aria-busy={view.kind === "loading" || busy} data-camoufox-state={view.kind}>
  <header class="ob-head">
    <h2 id="camoufox-title">Browser</h2>
    <p>This host's own browser. Logins stay on the host.</p>
  </header>
  <div class="ob-frame">
    <div class="ob-tabs">
      <div class="ob-tab">
        <span class="ob-globe" aria-hidden="true"></span>
        <span class="ob-tab-name">Camoufox</span>
      </div>
      {#if view.kind === "ready" && view.status.bus !== "unavailable"}
        <span class="ob-tab-state" role="status">{view.status.running ? "Running" : "Off"}</span>
      {/if}
    </div>
    <div class="ob-bar" role="toolbar" aria-label="Browser controls">
      <button type="button" class="ob-icon" disabled={view.kind === "loading" || busy} onclick={refresh}>
        {view.kind === "loading" ? "Loading..." : "Refresh"}
      </button>
      {#if canControl && view.kind === "ready" && view.status.installed !== false}
        {#if view.status.running}
          {#if confirmStop}
            <button type="button" class="ob-icon danger" disabled={busy} onclick={() => void handlePower("stop")}>Confirm stop</button>
            <button type="button" class="ob-icon" disabled={busy} onclick={() => { confirmStop = false; }}>Cancel</button>
          {:else}
            <button type="button" class="ob-icon" disabled={busy} onclick={() => { confirmStop = true; }}>Stop</button>
          {/if}
        {:else}
          <button type="button" class="ob-icon" disabled={busy} onclick={() => void handlePower("start")}>
            {busy ? "Starting..." : "Start"}
          </button>
        {/if}
      {/if}
      <span class="ob-address" aria-label="Viewer address">{viewerHref ?? "Host browser"}</span>
    </div>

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
        {viewerHref} {embedSrc} {canControl} {showPassword} {frameTick} {frameError}
        onRevealPassword={revealPassword}
        onReload={reloadFrame}
        onFrameError={(message) => { frameError = message || null; }}
      />
    {/if}
  </div>
  </div>
</section>

<style>
  .ob-browser { display: grid; gap: var(--feature-gap, 0.75rem); min-width: 0; }
  .ob-head h2 { margin: 0; font-size: 1.5rem; font-weight: 600; letter-spacing: -0.02em; }
  /* The phone shell already prints the app name in its own bar, so the in-panel heading is
     kept for assistive tech instead of repeating the title. */
  :global(.workspace:is([data-chrome="ios"], [data-chrome="android"])) .ob-head h2 {
    position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
    overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0;
  }
  .ob-head p { margin: 0.2rem 0 0; font-size: 0.875rem; color: var(--muted); }
  .ob-frame { display: grid; min-width: 0; border-radius: var(--feature-panel-radius, 0.75rem); overflow: hidden; background: var(--panel-solid, var(--card)); box-shadow: inset 0 0 0 0.5px var(--sep); }
  .ob-tabs { display: flex; align-items: flex-end; gap: 0.35rem; min-width: 0; padding: 0.4rem 0.45rem 0; background: var(--fill); }
  .ob-tab { display: flex; align-items: center; gap: 0.4rem; height: 2rem; max-width: 13rem; padding: 0 0.7rem; border-radius: 0.625rem 0.625rem 0 0; background: var(--panel-solid, var(--bg)); color: var(--text); font-size: 0.8rem; }
  .ob-globe { width: 0.7rem; height: 0.7rem; border-radius: 999px; background: var(--muted); opacity: 0.7; }
  .ob-tab-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ob-tab-state { margin: 0 0.45rem 0.35rem auto; font-size: 0.75rem; color: var(--muted); }
  .ob-bar { display: flex; align-items: center; gap: 0.25rem; min-width: 0; padding: 0.35rem 0.45rem; background: var(--panel-solid, var(--bg)); }
  .ob-icon { border: 0; background: transparent; border-radius: 999px; min-height: var(--ui-control-height, 2rem); padding: 0.2rem 0.65rem; font-size: 0.8125rem; }
  .ob-icon:hover:not(:disabled) { background: var(--fill); }
  .ob-icon.danger { color: var(--danger); }
  .ob-address { flex: 1 1 auto; min-width: 0; margin-left: 0.35rem; padding: 0.35rem 0.8rem; border-radius: 999px; background: color-mix(in srgb, var(--fill) 75%, transparent); color: var(--muted); font-size: 0.8125rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  @container feature (max-width: 640px) {
    /* Edge to edge on phones: no nested rounded card around the browser. */
    .ob-frame { border: 0; border-radius: 0; box-shadow: none; }
    .ob-bar { flex-wrap: wrap; }
  }
  @container feature (max-width: 320px) {
    .ob-address { flex-basis: 100%; margin-left: 0; }
  }
  .ob-stage { min-width: 0; padding: 0 0.15rem 0.15rem; }
  .cf-detail { margin: 0; font-size: 0.8125rem; color: var(--muted); overflow-wrap: anywhere; }
</style>
