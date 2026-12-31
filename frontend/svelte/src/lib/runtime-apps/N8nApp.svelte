<script lang="ts">
  import "./runtime-diagnostics.css";
  import { onMount } from "svelte";
  import EmbeddedFrame from "../shell/EmbeddedFrame.svelte";
  import { ApiError, readN8nApp, safeDashboardUrl, n8nEmbedSrc, type ManagedAppItem } from "./runtime-apps-api.ts";

  let { onOpenManagedApps }: { onOpenManagedApps?: () => void } = $props();

  type N8nView =
    | { kind: "loading" }
    | { kind: "ready"; app: ManagedAppItem | null }
    | { kind: "error"; message: string };

  let view = $state<N8nView>({ kind: "loading" });
  let checking = $state(true);
  let frameTick = $state(0);
  let frameError = $state<string | null>(null);
  let activeController: AbortController | undefined;
  let generation = 0;

  let app = $derived(view.kind === "ready" ? view.app : null);
  let dashboardHref = $derived.by<string | null>(() => {
    if (!app) return null;
    return safeDashboardUrl(app.publicDashboardUrl);
  });
  let embedSrc = $derived(n8nEmbedSrc(dashboardHref, typeof window === "undefined" ? "" : window.location.origin));
  let installed = $derived(Boolean(app?.installed) && app?.state !== "not-installed");
  let live = $derived(installed && app?.state === "running" && app?.healthy !== false);

  function tone(target: ManagedAppItem | null): "ok" | "danger" | "warn" | "neutral" {
    if (!target || !target.installed) return "warn";
    if (target.state === "running" && target.healthy === true) return "ok";
    if (target.state === "unhealthy" || target.state === "error" || target.healthy === false) return "danger";
    if (target.state === "starting") return "warn";
    return "neutral";
  }

  async function loadN8n() {
    const run = ++generation;
    activeController?.abort();
    const ctrl = (activeController = new AbortController());
    checking = true;
    if (view.kind !== "ready") view = { kind: "loading" };
    try {
      const next = await readN8nApp(ctrl.signal);
      if (run === generation && !ctrl.signal.aborted) view = { kind: "ready", app: next };
    } catch (err) {
      if (run === generation && !ctrl.signal.aborted) {
        view = { kind: "error", message: err instanceof ApiError ? err.message : "Could not load n8n status. Check the backend and retry." };
      }
    } finally {
      if (!ctrl.signal.aborted) checking = false;
    }
  }

  function reloadFrame() {
    frameError = null;
    frameTick += 1;
  }

  export function refresh() { void loadN8n(); }

  onMount(() => {
    void loadN8n();
    return () => { generation++; activeController?.abort(); };
  });
</script>

<section class="n8n" aria-labelledby="n8n-title" aria-busy={checking} data-n8n-state={view.kind}>
  <header class="feature-header n8n-bar">
    <div class="n8n-id">
      <span class="n8n-mark" aria-hidden="true">n8n</span>
      <h2 id="n8n-title" class="app-title">Workflow Automation</h2>
      {#if view.kind === "ready"}
        <span class="pill" data-tone={tone(app)}>{app?.installed ? app.state : "Not installed"}</span>
        {#if app?.healthy !== null && app?.healthy !== undefined}
          <span class="pill" data-tone={app.healthy ? "ok" : "danger"}>{app.healthy ? "healthy" : "unhealthy"}</span>
        {/if}
        {#if app?.version}<span class="pill">v{app.version.replace(/^v/i, "")}</span>{/if}
      {/if}
    </div>
    <div class="n8n-actions">
      <button type="button" class="n8n-small" disabled={checking} onclick={refresh}>
        {checking ? "Checking…" : "Refresh status"}
      </button>
      {#if live && app?.dashboardAvailable && embedSrc}
        <button type="button" class="n8n-small" onclick={reloadFrame}>Reload editor</button>
      {/if}
      {#if live && app?.dashboardAvailable && dashboardHref}
        <a class="n8n-link" href={dashboardHref} target="_blank" rel="noopener noreferrer">Open n8n</a>
      {/if}
    </div>
  </header>

  {#if view.kind === "loading" && !app}
    <p class="n8n-note" role="status">Checking n8n status on the host...</p>
  {:else if view.kind === "error"}
    <p class="feedback error" role="alert">{view.message}</p>
  {:else if !installed || !live || !app?.dashboardAvailable || !embedSrc}
    <div class="n8n-fallback">
      {#if !installed}
        <strong>n8n is unavailable on this host.</strong>
        <p>Open Managed Apps to see installation options for this host.</p>
      {:else if !live}
        <strong>n8n is {app?.state === "running" ? "unhealthy" : app?.state}.</strong>
        {#if app?.supportedActions.includes("start") && app.state === "stopped"}
          <p>Start the service from Managed Apps, then refresh its status here.</p>
        {/if}
      {:else if !app?.dashboardAvailable || !dashboardHref}
        <strong>n8n has no dashboard address available.</strong>
        <p>Check its dashboard settings in Managed Apps.</p>
      {:else}
        <strong>n8n requires a separate HTTPS address for embedding.</strong>
        <p>Use Open n8n to open the configured dashboard in a new tab.</p>
      {/if}
      {#if onOpenManagedApps}
        <button type="button" class="primary" onclick={onOpenManagedApps}>Open Managed Apps</button>
      {/if}
    </div>
  {:else}
    {#if frameError}<p class="feedback error" role="alert">{frameError}</p>{/if}
    <div class="n8n-frame">
      {#key frameTick}
        <EmbeddedFrame policy="runtime-workspace" src={embedSrc} title="n8n workflow editor"
          height="clamp(20rem, 62dvh, 48rem)"
          onload={() => { frameError = null; }}
          onerror={() => { frameError = "The n8n editor could not be framed. Open it externally instead."; }} />
      {/key}
    </div>
    <p class="n8n-note">
      n8n may refuse framing through its own headers. If the pane stays blank, use Open n8n.
    </p>
  {/if}
  {#if app}
    <details class="runtime-diagnostics" open={!embedSrc || !live}>
      <summary>Host diagnostics</summary>
      <dl>
        {#if installed}<div><dt>Installation</dt><dd>{app.installationType}</dd></div>{/if}
        <div><dt>Service state</dt><dd>{app.state.replace("-", " ")}</dd></div>
        <div><dt>Health check</dt><dd data-tone={app.healthy === null ? undefined : app.healthy ? "ok" : "danger"}>{app.healthy === null ? "Unchecked" : app.healthy ? "Passed" : "Failed"}</dd></div>
        <div><dt>Dashboard</dt><dd>{dashboardHref ? new URL(dashboardHref).host : "Unconfigured"}</dd></div>
      </dl>
      {#if app.diagnostic}<p class="n8n-diag">{app.diagnostic}</p>{/if}
      {#if app.domainDiagnostic}<p class="n8n-diag">{app.domainDiagnostic}</p>{/if}
    </details>
  {/if}
</section>

<style>
  .n8n { display: grid; gap: var(--feature-gap, 0.625rem); min-width: 0; }
  .n8n-bar {
    display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; flex-wrap: wrap;
    padding: 0.5rem 0.75rem; border: 1px solid var(--border); border-radius: var(--feature-panel-radius, 0.5rem); background: var(--feature-panel, var(--panel));
  }
  .n8n-id, .n8n-actions { display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; min-width: 0; }
  .n8n-mark {
    display: inline-grid; place-items: center; width: 2rem; height: 2rem; border-radius: var(--ui-control-radius);
    background: var(--accent); color: var(--accent-text); font-size: 0.6875rem; font-weight: 700;
  }
  .n8n-bar h2 { margin: 0; font-size: 0.9375rem; }
  .n8n-small { min-height: var(--ui-control-height); }
  .n8n-link {
    display: inline-flex; align-items: center; min-height: var(--ui-control-height, 2rem); padding: 0.1875rem 0.625rem;
    border: 1px solid var(--accent); border-radius: var(--ui-control-radius); background: var(--accent);
    color: var(--accent-text); font-size: 0.75rem; font-weight: 600; text-decoration: none; white-space: nowrap;
  }
  .n8n-frame { border: 1px solid var(--border); border-radius: var(--feature-panel-radius); overflow: hidden; background: var(--surface); }
  .n8n-fallback {
    display: grid; justify-items: start; gap: var(--feature-gap); padding: var(--feature-gap, 0.75rem); border: 1px solid var(--border);
    border-radius: var(--feature-panel-radius, 0.5rem); background: var(--feature-panel, var(--surface));
  }
  .n8n-fallback > * { max-width: 65ch; overflow-wrap: anywhere; }
  .n8n-fallback p, .n8n-note { margin: 0; font-size: 0.8125rem; color: var(--muted); }
  .n8n-diag { margin: 0; padding: .5rem var(--feature-gap, 0.75rem); color: var(--warn); overflow-wrap: anywhere; }
  .pill { display: inline-block; padding: 0.125rem 0.5rem; border: 1px solid var(--border); border-radius: 999px; font-size: 0.75rem; color: var(--muted); }
  .pill[data-tone="ok"] { color: var(--ok); background: var(--ok-bg); border-color: var(--ok); }
  .pill[data-tone="danger"] { color: var(--danger); background: var(--danger-bg); border-color: var(--danger); }
  .pill[data-tone="warn"] { color: var(--warn); background: var(--warn-bg); border-color: var(--warn); }
  @container feature (max-width: 400px) {
    .n8n-fallback button { width: 100%; }
    .n8n-actions button, .n8n-actions a { flex: 1 1 auto; justify-content: center; }
  }
  button, .n8n-link { transition: background-color var(--dur-fast) var(--ease-standard); }
  button:focus-visible, .n8n-link:focus-visible { outline: var(--focus-width) solid var(--accent); outline-offset: var(--focus-inset); }
</style>
