<script lang="ts">
  import "./runtime-diagnostics.css";
  import { untrack } from "svelte";
  import EmbeddedFrame from "../shell/EmbeddedFrame.svelte";
  import { getWindowVisibilityContext } from "../window-visibility.ts";
  const visibility = getWindowVisibilityContext();
  import { ApiError, readCamoufoxPassword, type CamoufoxStatus, type CamoufoxViewerTransport } from "./runtime-apps-api.ts";

  let { status, transport, viewer, checking, connectionError, retry }: {
    status: CamoufoxStatus;
    transport: CamoufoxViewerTransport | null;
    viewer: { src: string; hasPassword: boolean } | null;
    checking: boolean;
    connectionError: string;
    retry: () => void;
  } = $props();

  let frameError = $state(false);
  let openDiagnostics = $state(true);
  let password = $state("");
  let passwordError = $state("");
  let readingPassword = $state(false);
  let passwordRequest: AbortController | undefined;
  let passwordTimer: ReturnType<typeof setTimeout> | undefined;

  function hidePassword() {
    passwordRequest?.abort();
    clearTimeout(passwordTimer);
    password = "";
    readingPassword = false;
    passwordError = "";
  }

  async function revealPassword() {
    hidePassword();
    const ctrl = (passwordRequest = new AbortController());
    readingPassword = true;
    try {
      const value = await readCamoufoxPassword(ctrl.signal);
      if (ctrl.signal.aborted) return;
      password = value;
      passwordTimer = setTimeout(hidePassword, 30_000);
    } catch (error) {
      if (!ctrl.signal.aborted) passwordError = error instanceof ApiError ? error.message : "Could not read the VNC password.";
    } finally {
      if (!ctrl.signal.aborted) readingPassword = false;
    }
  }

  $effect(() => {
    if (!viewer || !openDiagnostics || visibility?.isWindowVisible() === false) untrack(hidePassword);
    return hidePassword;
  });

  let diagnosis = $derived.by(() => {
    if (transport?.state === "client-only") return "Browser check required";
    if (transport?.reachable) return "HTTPS responded";
    if (transport) return transport.state === "unconfigured" ? "Unconfigured" : "Check failed";
    return checking && status.running ? "Checking…" : "Unchecked";
  });
</script>

<svelte:document onvisibilitychange={() => { if (document.hidden) hidePassword(); }} />

{#if connectionError}
  <div class="cf-message feedback error" role="alert">
    <p>{connectionError}</p>
    <button type="button" disabled={checking} onclick={retry}>Retry connection</button>
  </div>
{:else if status.bus !== "unavailable" && status.installed !== false && status.running}
  {#if viewer}
    <div class="cf-viewer">
      <div class="cf-command">
        <button type="button" onclick={() => { frameError = false; retry(); }}>Reconnect viewer</button>
        <a href={viewer.src} target="_blank" rel="noopener noreferrer">Open viewer in new tab</a>
      </div>
      {#if frameError}
        <p class="feedback error" role="alert">The viewer frame failed to load. Reconnect or open it in a new tab.</p>
      {/if}
      {#key viewer.src}
        <EmbeddedFrame policy="camoufox-viewer" src={viewer.src} title="Camoufox browser"
          height="clamp(18rem, 60dvh, 46rem)" onerror={() => { frameError = true; }} />
      {/key}
    </div>
  {:else}
    <p class="cf-message" role="status">{checking ? "Checking the viewer connection…" : "The local viewer did not respond."}</p>
  {/if}
{:else if status.installed && status.bus !== "unavailable"}
  <p class="cf-message">{status.activeState === "failed" ? "The browser service stopped with an error." : "The browser session is off."}</p>
{/if}

<details class="cf-diagnostics runtime-diagnostics" bind:open={openDiagnostics}>
  <summary>Connection diagnostics</summary>
  <dl>
    {#if status.unit}<div><dt>Service unit</dt><dd><code>{status.unit}</code></dd></div>{/if}
    {#if status.bus}<div><dt>Service manager</dt><dd data-tone={status.bus === "unavailable" ? "warn" : "ok"}>{status.bus === "ok" ? "Responding" : "Unavailable"}</dd></div>{/if}
    <div><dt>Installation</dt><dd>{status.bus === "unavailable" || status.installed === undefined ? "Unknown" : status.installed ? "Installed" : "Missing"}</dd></div>
    {#if status.activeState && status.installed}<div><dt>Service state</dt><dd>{status.activeState}</dd></div>{/if}
    {#if status.unitFileState && status.installed}<div><dt>Unit file state</dt><dd>{status.unitFileState}</dd></div>{/if}
    <div>
      <dt>Local viewer</dt>
      <dd data-tone={status.viewerReady ? "ok" : status.running && !checking ? "warn" : undefined}>
        {status.viewerReady ? "Responding" : status.running && status.viewerReady === false ? checking ? "Waiting…" : "Unreachable" : "Unchecked"}
      </dd>
    </div>
    <div><dt>Viewer HTTPS</dt><dd data-tone={transport?.reachable ? "ok" : transport ? "warn" : undefined}>{diagnosis}</dd></div>
    {#if viewer}<div><dt>VNC password</dt><dd>{viewer.hasPassword ? "Stored on host" : "Host copy unavailable"}</dd></div>{/if}
  </dl>
  {#if viewer?.hasPassword}
    <div class="cf-command">
      {#if password}
        <label class="cf-password">
          <span>VNC password</span>
          <input type="text" value={password} autocomplete="off" readonly />
        </label>
        <button type="button" onclick={hidePassword}>Hide password</button>
      {:else}
        <button type="button" disabled={readingPassword} onclick={() => void revealPassword()}>
          {readingPassword ? "Reading…" : "Reveal VNC password"}
        </button>
      {/if}
      {#if passwordError}<p class="feedback error" role="alert">{passwordError}</p>{/if}
    </div>
  {/if}
  {#if transport?.state === "client-only"}<p>{transport.message}</p>{/if}
</details>

<style>
  .cf-message, .cf-viewer {
    min-width: 0; border: var(--feature-rule); border-radius: var(--feature-panel-radius);
    background: var(--feature-panel); overflow-wrap: anywhere;
  }
  .cf-message { display: flex; gap: var(--feature-gap); flex-wrap: wrap; align-items: center; justify-content: space-between; margin: 0; padding: var(--feature-gap, 0.75rem); }
  .cf-message p, .cf-diagnostics p { margin: 0; }
  .cf-diagnostics p { padding: 0 var(--feature-gap, 0.75rem) var(--feature-gap, 0.75rem); color: var(--muted); }
  .cf-command { display: flex; align-items: center; gap: var(--feature-gap); flex-wrap: wrap; padding: var(--feature-gap, 0.75rem); }
  .cf-password { display: grid; min-width: 0; gap: .25rem; }
  .cf-password input { width: 100%; }
  button, a { min-height: var(--ui-control-height); }
  a { display: inline-flex; align-items: center; color: var(--feature-action); }
  button, a, input { transition: background-color var(--dur-fast) var(--ease-standard); }
  :is(button, a, input):focus-visible { outline: var(--focus-width) solid var(--accent); outline-offset: var(--focus-inset); }
</style>
