<script lang="ts">
  import type { CamoufoxSession, CamoufoxStatus } from "./runtime-apps-api.ts";

  let {
    status, session, sessionNote, viewerHref, embedSrc, canControl,
    frameTick, frameError,
    onReload, onFrameError,
  }: {
    status: CamoufoxStatus;
    session: CamoufoxSession | null;
    sessionNote: string | null;
    viewerHref: string | null;
    embedSrc: string | null;
    canControl: boolean;
    frameTick: number;
    frameError: string | null;
    onReload: () => void;
    onFrameError: (message: string) => void;
  } = $props();

  let frameReady = $derived(status.running && Boolean(embedSrc));
</script>

<details class="cf-session">
  <summary>Session</summary>
  <p class="cf-note">{status.unit ?? "camoufox-vnc"}{status.activeState ? ` · ${status.activeState}` : ""}</p>
  {#if !canControl}
    <p class="cf-note" role="status">Owner or Operator role is required to open the split-origin viewer.</p>
  {:else if sessionNote}
    <p class="cf-note">{sessionNote}</p>
  {:else if session}
    <div class="cf-rowline">
      <span class="cf-label">Password</span>
      <span>{session.hasPassword ? "Stored on host" : "Not configured"}</span>
    </div>
    {#if viewerHref}
      <div class="cf-rowline">
        <button type="button" disabled={!frameReady} onclick={onReload}>Reload viewer</button>
        <a class="cf-link" href={viewerHref} target="_blank" rel="noopener noreferrer">Open in new tab</a>
      </div>
    {:else}
      <p class="cf-note">The split-origin viewer origin is not configured on this host.</p>
    {/if}
  {:else}
    <p class="cf-note">Viewer session configuration was not returned by the host.</p>
  {/if}
</details>

{#if !canControl}
  <div class="cf-placeholder">Viewer embed is hidden for this role.</div>
{:else if status.installed === false || status.bus === "unavailable"}
  <div class="cf-placeholder">
    <strong>Camoufox cannot start on this host.</strong>
    <p>Check the Camoufox service on the host, then refresh its status.</p>
  </div>
{:else if !status.running}
  <div class="cf-placeholder">
    <strong>The browser session is off.</strong>
    <p>Start it to stream a real Firefox from the host. Logins and open tabs persist on the host disk between sessions.</p>
  </div>
{:else if !embedSrc}
  <div class="cf-placeholder">
    <strong>Secure embedding is unavailable.</strong>
    <p>Check the noVNC host configuration, then refresh the session.</p>
  </div>
{:else}
  {#if frameError}<p class="feedback error" role="alert">{frameError}</p>{/if}
  <div class="cf-embed">
    {#key frameTick}
      <iframe referrerpolicy="no-referrer"
        src={embedSrc}
        title="Camoufox remote browser"
        allow="clipboard-read; clipboard-write; fullscreen"
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
        onload={() => onFrameError("")}
        onerror={() => onFrameError("The viewer frame could not be loaded. Reload it or open the viewer in a new tab.")}
      ></iframe>
    {/key}
  </div>
{/if}

<style>
  .cf-session { margin: 0.35rem 0.5rem 0.15rem; font-size: 0.8125rem; }
  .cf-session summary { cursor: pointer; min-height: var(--ui-control-height); padding-block: .5rem; color: var(--muted); }
  .cf-session[open] { display: grid; gap: 0.4rem; }
  .cf-rowline { display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; }
  .cf-label { color: var(--muted); }
  .cf-note { margin: 0; font-size: 0.8125rem; color: var(--muted); overflow-wrap: anywhere; }
  .cf-session button, .cf-link {
    display: inline-flex; align-items: center; color: var(--feature-action);
    min-height: var(--ui-control-height); padding: 0.15rem 0.55rem; font-size: 0.8125rem; text-decoration: none;
  }
  .cf-session button:hover, .cf-link:hover { background: var(--fill); }
  .cf-embed { overflow: hidden; background: var(--surface); }
  .cf-embed iframe { display: block; width: 100%; height: clamp(18rem, 60dvh, 46rem); border: 0; }
  .cf-placeholder {
    display: grid; gap: 0.375rem; justify-items: center; text-align: center;
    padding: 2rem var(--feature-padding); background: var(--feature-panel); border-radius: var(--feature-panel-radius);
  }
  .cf-placeholder p { margin: 0; font-size: 0.875rem; color: var(--muted); max-width: 28rem; }
</style>
