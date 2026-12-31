<script lang="ts">
  import { untrack } from "svelte";
  import {
    ApiError, connectCamoufoxViewer, probeCamoufoxViewer, readCamoufoxStatus, setCamoufoxPower,
    type CamoufoxPowerAction, type CamoufoxStatus, type CamoufoxViewerTransport,
  } from "./runtime-apps-api.ts";
  import CamoufoxViewer from "./CamoufoxViewer.svelte";

  let { role = null }: { role?: "viewer" | "operator" | "owner" | null } = $props();

  let status = $state<CamoufoxStatus | null>(null);
  let transport = $state<CamoufoxViewerTransport | null>(null);
  let viewer = $state<{ src: string; hasPassword: boolean } | null>(null);
  let checking = $state(true);
  let powerAction = $state<CamoufoxPowerAction | null>(null);
  let confirmStop = $state(false);
  let notice = $state("");
  let statusError = $state("");
  let connectionError = $state("");
  let activeController: AbortController | undefined;
  let actionController: AbortController | undefined;

  let canControl = $derived(role === "operator" || role === "owner");
  let canPower = $derived(canControl && !statusError && status?.installed === true && status.bus !== "unavailable"
    && status.loadState !== "masked" && status.loadState !== "error" && status.loadState !== "bad-setting"
    && status.activeState !== "activating" && status.activeState !== "deactivating");
  let serviceLabel = $derived.by(() => {
    if (!status) return statusError ? "Status unavailable" : "Checking status";
    if (status.bus === "unavailable") return "Service unavailable";
    if (status.installed === false) return "Browser unavailable";
    if (status.running) return "Running on the server";
    if (status.activeState === "activating") return "Starting";
    if (status.activeState === "deactivating") return "Stopping";
    return status.activeState === "failed" ? "Service failed" : "Stopped";
  });

  async function loadCamoufox() {
    activeController?.abort();
    const ctrl = (activeController = new AbortController());
    checking = true;
    confirmStop = false;
    statusError = "";
    connectionError = "";
    viewer = null;
    transport = null;
    let loadedStatus = false;
    try {
      let latest = await readCamoufoxStatus(ctrl.signal);
      ctrl.signal.throwIfAborted();
      status = latest;
      loadedStatus = true;
      // The systemd service can go active before noVNC starts listening.
      for (let retry = 0; latest.running && latest.viewerReady === false && retry < 3; retry++) {
        await new Promise((resolve) => setTimeout(resolve, 750));
        ctrl.signal.throwIfAborted();
        latest = await readCamoufoxStatus(ctrl.signal);
        ctrl.signal.throwIfAborted();
        status = latest;
      }
      if (!latest.running || latest.viewerReady === false || !canControl) return;

      transport = await probeCamoufoxViewer(ctrl.signal);
      ctrl.signal.throwIfAborted();
      if (!transport.reachable && transport.state !== "client-only") {
        connectionError = transport.message;
        return;
      }
      const next = await connectCamoufoxViewer(window.location.origin, ctrl.signal);
      ctrl.signal.throwIfAborted();
      viewer = next;
    } catch (err) {
      if (ctrl.signal.aborted) return;
      if (loadedStatus && status?.running) connectionError = err instanceof ApiError ? err.message : "Could not check the viewer connection.";
      else {
        status = null;
        statusError = err instanceof ApiError ? err.message : "Could not load Camoufox service status.";
      }
    } finally {
      if (!ctrl.signal.aborted) checking = false;
    }
  }

  async function handlePower(action: CamoufoxPowerAction) {
    if (!canPower || powerAction || checking) return;
    const operation = (actionController = new AbortController());
    powerAction = action;
    confirmStop = false;
    notice = "";
    let failure = "";
    try {
      const next = await setCamoufoxPower(action, operation.signal);
      if (operation.signal.aborted) return;
      if (next.bus === "unavailable" || next.running !== (action === "start")) {
        failure = `The host did not confirm that Camoufox ${action === "start" ? "started" : "stopped"}.`;
      }
    } catch (err) {
      if (operation.signal.aborted) return;
      failure = err instanceof ApiError ? err.message : `Could not ${action} the Camoufox service.`;
    }
    if (operation.signal.aborted) return;
    await loadCamoufox();
    if (operation.signal.aborted) return;
    if (failure) statusError = failure;
    else if (status && !statusError && status.bus !== "unavailable" && status.running === (action === "start")) {
      notice = action === "start" ? "Camoufox display started." : "Camoufox display stopped.";
    }
    powerAction = null;
  }

  export function refresh() {
    if (powerAction || !canControl) return;
    notice = "";
    void loadCamoufox();
  }

  $effect(() => {
    const allowed = canControl;
    untrack(() => {
      powerAction = null;
      if (allowed) void loadCamoufox();
      else {
        checking = false;
        viewer = null;
        status = null;
      }
    });
    return () => { activeController?.abort(); actionController?.abort(); };
  });
</script>

<section class="cf-app" aria-label="Camoufox Browser" data-camoufox-state={checking ? "loading" : status ? "ready" : "error"}>
  {#if !canControl}
    <p class="feedback pending">An Operator or Owner device can manage this browser.</p>
  {:else}
    <header class="cf-bar">
      <div>
        <strong class="cf-state" class:running={status?.running && !statusError} role="status">{serviceLabel}</strong>
        {#if status?.detail}<p>{status.detail}</p>{/if}
      </div>
      <div class="cf-actions" role="group" aria-label="Browser controls">
        {#if !connectionError}
          <button type="button" disabled={checking || powerAction !== null} onclick={refresh}>
            {checking && !powerAction ? "Checking…" : "Refresh"}
          </button>
        {/if}
        {#if canPower && status}
          {#if confirmStop}
            <button type="button" class="danger" onclick={() => void handlePower("stop")}>Confirm stop</button>
            <button type="button" onclick={() => { confirmStop = false; }}>Cancel</button>
          {:else if status.running}
            <button type="button" disabled={checking || powerAction !== null} onclick={() => { confirmStop = true; }}>
              {powerAction === "stop" ? "Stopping…" : "Stop browser"}
            </button>
          {:else}
            <button type="button" class="primary" disabled={checking || powerAction !== null} onclick={() => void handlePower("start")}>
              {powerAction === "start" ? "Starting…" : "Turn the browser on"}
            </button>
          {/if}
        {/if}
      </div>
    </header>

    {#if notice}<p class="feedback ok" role="status">{notice}</p>{/if}
    {#if statusError}<p class="feedback error" role="alert">{statusError}</p>{/if}

    {#if status}
      <CamoufoxViewer {status} {transport} {viewer} {checking} {connectionError} retry={refresh} />
    {/if}
  {/if}
</section>

<style>
  .cf-app { display: grid; gap: var(--feature-gap); min-width: 0; }
  .cf-bar {
    display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: var(--feature-gap);
    padding: var(--feature-gap, 0.75rem); border: var(--feature-rule); border-radius: var(--feature-panel-radius);
    background: var(--feature-panel); overflow-wrap: anywhere;
  }
  .cf-state.running { color: var(--ok); }
  .cf-bar p { margin: .25rem 0 0; color: var(--muted); }
  .cf-actions { display: flex; align-items: center; flex-wrap: wrap; gap: .375rem; }
  .cf-actions button { min-height: var(--ui-control-height); }
  @container feature (max-width: 28rem) {
    .cf-actions { width: 100%; }
    .cf-actions button { flex: 1 1 auto; }
  }
  button { transition: background-color var(--dur-fast) var(--ease-standard); }
  button:focus-visible { outline: var(--focus-width) solid var(--accent); outline-offset: var(--focus-inset); }
</style>
