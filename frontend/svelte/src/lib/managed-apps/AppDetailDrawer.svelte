<script lang="ts">
  import { onMount } from "svelte";
  import EmbeddedFrame from "../shell/EmbeddedFrame.svelte";
  import BackupsTab from "./BackupsTab.svelte";
  import JobsLogsTab from "./JobsLogsTab.svelte";
  import LifecycleTab from "./LifecycleTab.svelte";
  import { brandFor, dashboardLink } from "./appdeck-catalog";
  import {
    createAppDeckDetail, DETAIL_TABS, initialDetailState, type DetailState, type DetailTab,
  } from "./appdeck-detail";
  import { requestProxyFrame, type ProxyFrame } from "./appdeck-proxy";
  import { isRunning, lifecycleActions } from "./appdeck-view";
  import { type ManagedAppItem } from "./managed-apps-api";

  let {
    app,
    onclose,
    onchanged,
    allowLoopback = true,
    refreshing = false,
  }: {
    app: ManagedAppItem;
    onclose: () => void;
    onchanged: () => void;
    allowLoopback?: boolean;
    refreshing?: boolean;
  } = $props();

  const JOB_LABEL = { install: "Install", update: "Update", uninstall: "Uninstall", restore: "Restore" } as const;
  let controller = $state<ReturnType<typeof createAppDeckDetail> | undefined>(undefined);
  let detail = $state<DetailState>(initialDetailState());
  let lastRevision = 0;
  let jobActive = $derived(detail.trackedJob?.status === "queued" || detail.trackedJob?.status === "running");
  let actionBusy = $derived(detail.busy ?? (jobActive ? "job" : refreshing ? "refresh" : null));

  // The proxied frame is opt-in: the ticket is short lived, so asking for it on
  // mount would spend one on every drawer open even when the operator never
  // embeds the dashboard.
  let frame = $state<ProxyFrame | null>(null);
  let frameState = $state<"idle" | "loading" | "error">("idle");
  let frameError = $state<string | null>(null);
  let frameAbort: AbortController | undefined;

  let dialog: HTMLDialogElement;
  onMount(() => {
    const trigger = document.activeElement;
    dialog.showModal();
    controller = createAppDeckDetail(app.id, (next) => {
      detail = next;
      // A finished lifecycle action may have installed, uninstalled, or moved
      // the app, so the deck is re-read by the parent instead of patched here.
      if (next.revision !== lastRevision) {
        lastRevision = next.revision;
        onchanged();
      }
    });
    void controller.loadTab("lifecycle");
    return () => {
      dialog.close();
      frameAbort?.abort();
      controller?.dispose();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  });
  $effect(() => {
    if (!detail.trackedJob || !jobActive || detail.trackingError) return;
    const timer = setTimeout(() => void controller?.refreshJob(), 2_000);
    return () => clearTimeout(timer);
  });

  let brand = $derived(brandFor(app.id, app.name));
  let running = $derived(isRunning(app));
  let actions = $derived(lifecycleActions(app, app.supportedActions));
  let dashboard = $derived(dashboardLink(app, brand.port, allowLoopback));
  let canEmbed = $derived(app.installed && app.dashboardAvailable);
  $effect(() => { if (!canEmbed) closeFrame(); });

  function selectTab(tab: DetailTab) {
    if (!controller || controller.state.tab === tab) return;
    controller.setTab(tab);
    void controller.loadTab(tab);
  }

  async function loadFrame() {
    if (frameState === "loading") return;
    frameAbort?.abort();
    const controllerNext = new AbortController();
    frameAbort = controllerNext;
    frameState = "loading";
    frameError = null;
    try {
      const next = await requestProxyFrame(app.id, controllerNext.signal);
      if (controllerNext.signal.aborted || !canEmbed) return;
      frame = next;
      frameState = "idle";
    } catch (error) {
      if (controllerNext.signal.aborted) return;
      frame = null;
      frameState = "error";
      frameError = error instanceof Error ? error.message : "The app frame could not be authorized.";
    }
  }

  function closeFrame() {
    frameAbort?.abort();
    frame = null;
    frameState = "idle";
    frameError = null;
  }
</script>

<dialog class="feature-dialog" bind:this={dialog} aria-labelledby="app-detail-title" onclose={onclose}>
<div class="drawer">
  <header class="drawer-head">
    <span class="mark" style={`background:${brand.gradient}`} aria-hidden="true">{brand.glyph}</span>
    <div class="titles">
      <h3 id="app-detail-title">{brand.name}</h3>
      <p>{brand.tagline}</p>
    </div>
    <button class="close" onclick={() => dialog.close()} aria-label="Close app details">Close</button>
  </header>

  <div class="links">
    {#if dashboard}
      <a href={dashboard} target="_blank" rel="noopener noreferrer">Open dashboard</a>
    {/if}
    {#if canEmbed}
      {#if frame}
        <button class="ghost" onclick={closeFrame}>Close embedded view</button>
      {:else}
        <button class="ghost" disabled={frameState === "loading"} onclick={() => void loadFrame()}>
          {frameState === "loading" ? "Authorizing..." : "Open embedded view"}
        </button>
      {/if}
    {/if}
    {#if app.version}<span class="pill">v{app.version.replace(/^v/i, "")}</span>{/if}
  </div>

  {#if frameError}
    <p class="feedback error" role="alert">{frameError}</p>
  {/if}

  {#if frame}
    <div class="frame">
      <EmbeddedFrame policy="managed-dashboard" src={frame.url} title={`${brand.name} dashboard`}
        height="clamp(18rem, 55dvh, 40rem)" />
    </div>
    <p class="hint">
      The dashboard is served from its own host, so its scripts cannot reach this cockpit session.
      If the pane stays blank, open it in a dedicated tab instead.
    </p>
  {/if}

  {#if detail.notice}
    <p class="feedback ok" role="status">{detail.notice}</p>
  {/if}
  {#if detail.error}
    <p class="feedback error" role="alert">{detail.error}</p>
  {/if}
  {#if detail.trackedJob}
    <p class="feedback" class:error={detail.trackedJob.status === "failed" || detail.trackedJob.status === "interrupted"}
      role="status">{JOB_LABEL[detail.trackedJob.kind]} job {detail.trackedJob.status}.</p>
  {/if}
  {#if detail.trackingError}
    <div class="links">
      <p class="feedback error" role="alert">{detail.trackingError}</p>
      <button type="button" onclick={() => void controller?.refreshJob()}>Retry job status</button>
    </div>
  {/if}

  <div class="tabs" role="group" aria-label="App detail sections">
    {#each DETAIL_TABS as tab (tab.id)}
      <button
        id={`tab-${tab.id}`}
        aria-pressed={detail.tab === tab.id}
        class={detail.tab === tab.id ? "active" : ""}
        onclick={() => selectTab(tab.id)}
      >
        {tab.label}
      </button>
    {/each}
  </div>

  <div class="panel" id={`panel-${detail.tab}`} role="region" aria-labelledby={`tab-${detail.tab}`}>
    {#if !controller}
      <p>Loading app details...</p>
    {:else if detail.tab === "lifecycle"}
      <LifecycleTab
        appName={brand.name}
        installed={app.installed}
        {running}
        {actions}
        preflight={detail.preflight}
        update={detail.update}
        busy={actionBusy}
        onpreflight={() => void controller?.loadPreflight()}
        oncheckupdate={() => void controller?.checkUpdate()}
        onaction={(action) => void controller?.act(action)}
        oninstall={() => void controller?.install()}
        onupdate={() => void controller?.update()}
        onuninstall={() => void controller?.uninstall()}
      />
    {:else if detail.tab === "jobs"}
      <JobsLogsTab
        jobs={detail.jobs}
        logs={detail.logs}
        onjobs={() => void controller?.loadJobs()}
        onlogs={() => void controller?.loadLogs()}
      />
    {:else}
      <BackupsTab
        backups={detail.backups}
        canCreate={actions.backup}
        restoreBlocked={running || !!app.diagnostic || app.state === "error"}
        {running}
        busy={actionBusy}
        onload={() => void controller?.loadBackups()}
        onbackup={() => void controller?.act("backup")}
        onrestore={(backupId) => void controller?.restore(backupId)}
      />
    {/if}
  </div>
</div>
</dialog>

<style>
  dialog { width: 48rem; }
  .drawer { display: grid; grid-template-columns: minmax(0,1fr); gap: var(--feature-gap); overflow-wrap: anywhere; }
  .drawer-head { display: flex; align-items: center; gap: .625rem; }
  .mark {
    display: inline-grid; place-items: center; flex: 0 0 auto; width: 2.25rem; height: 2.25rem;
    border-radius: var(--ui-control-radius); color: white; font-weight: 700;
  }
  .titles { min-width: 0; flex: 1; }
  .titles p, .hint, .pill { margin: 0; font-size: .875em; color: var(--muted); }
  .links, .tabs { display: flex; align-items: center; gap: .5rem; flex-wrap: wrap; }
  .links a { display: inline-flex; align-items: center; min-height: var(--ui-control-height); color: var(--feature-action); }
  .links a, .tabs button {
    transition: background-color var(--dur-fast) var(--ease-standard), border-color var(--dur-fast) var(--ease-standard), color var(--dur-fast) var(--ease-standard);
  }
  .links a:hover { text-decoration: underline; }
  .tabs { gap: .25rem; }
  .drawer button:enabled:hover:not(.primary, .active) { background: var(--fill); }
  .tabs button.active { background: var(--feature-action); color: var(--accent-text); }
  .links a:focus-visible, .drawer button:focus-visible { outline: var(--focus-width) solid var(--accent); outline-offset: var(--focus-inset); }
  .panel { min-width: 0; }
</style>
