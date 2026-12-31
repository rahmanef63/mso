<script lang="ts">
  import { onMount } from "svelte";
  import EmbeddedFrame from "../shell/EmbeddedFrame.svelte";
  import type { ManagedAppItem } from "../managed-apps/managed-apps-api.ts";
  import { ApiError } from "../host-api.ts";
  import { managedT3Dashboard, readManagedT3, T3_CONNECT_URL } from "./t3-workspace.ts";

  let showing = $state(false);
  let managedApp = $state<ManagedAppItem | null>(null);
  let dashboard = $derived(managedT3Dashboard(managedApp, typeof window === "undefined" ? "" : window.location.origin));
  let managedState = $state<"loading" | "ready" | "error" | "denied">("loading");
  let active: AbortController | undefined;

  async function refresh() {
    active?.abort();
    const operation = (active = new AbortController());
    managedState = "loading";
    managedApp = null;
    try {
      const app = await readManagedT3(operation.signal);
      if (operation.signal.aborted) return;
      managedApp = app;
      managedState = "ready";
    } catch (error) {
      if (operation.signal.aborted) return;
      managedState = error instanceof ApiError && (error.status === 401 || error.status === 403) ? "denied" : "error";
    }
  }

  onMount(() => {
    void refresh();
    return () => active?.abort();
  });
</script>

<section aria-label="T3 Code workspace" data-t3-workspace>
  <div class="intro">
    {#if !showing}
      <h3>T3 Connect</h3>
      <p>Choose a paired environment with your T3 Connect account.</p>
    {/if}
    <div class="actions">
      <button type="button" class:primary={!showing} aria-expanded={showing} onclick={() => { showing = !showing; }}>
        {showing ? "Close embedded workspace" : "Open T3 Connect inside MSO"}
      </button>
      <a href={T3_CONNECT_URL} target="_blank" rel="noopener noreferrer">Open T3 Connect in a new tab</a>
    </div>
    {#if showing}
      <p>If the frame stays blank or sign-in is blocked, use the new tab and connect from T3 directly.</p>
    {/if}
    {#if !showing}
    <div class="managed">
      {#if dashboard}
        <a href={dashboard} target="_blank" rel="noopener noreferrer">Open managed T3 dashboard in a new tab</a>
      {:else if managedState === "loading"}
        <span role="status">Checking this host for an existing managed T3 dashboard...</span>
      {:else if managedState === "denied"}
        <span role="status">This device cannot read the managed T3 dashboard.</span>
      {:else if managedState === "error"}
        <span role="status">Could not check this host for a managed T3 dashboard.</span>
      {:else if !managedApp?.installed}
        <span>T3 Code is unavailable as a managed app on this host.</span>
      {:else if managedApp.state !== "running" || managedApp.healthy === false}
        <span>Managed T3 Code is {managedApp.healthy === false ? "unhealthy" : managedApp.state}.</span>
      {:else}
        <span>The running T3 service has no separate HTTPS dashboard available.</span>
      {/if}
      {#if managedState !== "denied"}
        <button type="button" onclick={refresh} disabled={managedState === "loading"}>Refresh host status</button>
      {/if}
      {#if managedApp?.diagnostic}<p>{managedApp.diagnostic}</p>{/if}
    </div>
    {/if}
  </div>
  {#if showing}
    <EmbeddedFrame policy="t3-connect" title="T3 Connect workspace" src={T3_CONNECT_URL} minHeight="17rem" grow />
  {/if}
</section>

<style>
  section {
    display: flex; flex-direction: column; min-inline-size: 0; min-block-size: 0;
    block-size: 100%; gap: var(--feature-gap, 0.75rem); color: var(--text);
  }
  .intro { background: var(--feature-panel); border-radius: var(--feature-panel-radius); display: grid; gap: var(--feature-gap, 0.75rem); padding: var(--feature-gap, 0.75rem); }
  h3, p { margin: 0; }
  p { max-width: 65ch; color: var(--muted); overflow-wrap: anywhere; }
  .actions, .managed { display: flex; align-items: center; flex-wrap: wrap; gap: var(--feature-gap, 0.75rem); }
  .managed { padding-block-start: var(--feature-gap); border-block-start: var(--feature-rule); color: var(--muted); }
  button, a {
    display: inline-flex; align-items: center; min-height: var(--ui-control-height, 2.25rem);
    min-width: 0; overflow-wrap: anywhere;
  }
  a { color: var(--feature-action); text-decoration: underline; }
  @media (pointer: coarse) { button, a { min-height: max(44px, var(--ui-control-height)); } }
  @container feature (max-width: 640px) {
    .intro { min-width: 0; max-width: 100%; }
    .actions > :is(button, a) { width: 100%; justify-content: center; text-align: center; }
  }
  button, a { transition: background-color var(--dur-fast) var(--ease-standard); }
  :is(button, a):focus-visible { outline: var(--focus-width) solid var(--accent); outline-offset: var(--focus-inset); }
</style>
