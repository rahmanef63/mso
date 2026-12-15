<script lang="ts">
  import { tick } from "svelte";
  import AppSquircleIcon from "./AppSquircleIcon.svelte";
  import { PINNED_DOCK_APPS, type DockAppDef } from "./shell-registry.ts";
  import "./WindowsStartMenu.css";

  let {
    open, dockApps, role = null, authenticated = true, signingOut = false,
    onOpenApp, onOpenRun, onLock, onSignOut, onClose,
  }: {
    open: boolean;
    dockApps: readonly DockAppDef[];
    role?: string | null;
    authenticated?: boolean;
    signingOut?: boolean;
    onOpenApp: (app: string, title: string, payload?: unknown, multi?: boolean) => void;
    onOpenRun: () => void;
    onLock: () => void;
    onSignOut: () => void;
    onClose: () => void;
  } = $props();

  let query = $state("");
  let showAllApps = $state(false);
  let searchEl = $state<HTMLInputElement>();
  let panel = $state<HTMLDivElement>();
  let trimmed = $derived(query.trim().toLowerCase());
  let listMode = $derived(showAllApps || Boolean(trimmed));
  let heading = $derived(trimmed ? "Search results" : showAllApps ? "All apps" : "Pinned");
  let entries = $derived.by(() => {
    if (!listMode) return dockApps.filter(item => PINNED_DOCK_APPS.has(item.app));
    return dockApps.filter(item => [item.title, item.label, item.app].some(field => field.toLowerCase().includes(trimmed)))
      .sort((a, b) => Number(!a.title.toLowerCase().startsWith(trimmed)) - Number(!b.title.toLowerCase().startsWith(trimmed))
        || a.title.localeCompare(b.title));
  });

  $effect(() => {
    if (!open) return;
    const trigger = document.activeElement;
    query = "";
    showAllApps = false;
    void tick().then(() => searchEl?.focus());
    return () => {
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  });

  function handleKey(event: KeyboardEvent) {
    if (!open || !panel || event.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
    if (event.key === "Tab") {
      const controls = panel.querySelectorAll<HTMLElement>("input,button:enabled");
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.target === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    }
    if (event.target === searchEl && event.key === "Enter" && trimmed && entries.length) {
      event.preventDefault();
      launch(entries[0]);
    }
    if (["ArrowDown", "ArrowUp"].includes(event.key)) {
      const buttons = [...panel.querySelectorAll<HTMLButtonElement>(".wsm-app")];
      const index = buttons.indexOf(event.target as HTMLButtonElement);
      if (index < 0 && event.target !== searchEl) return;
      event.preventDefault();
      const next = index + (event.key === "ArrowDown" ? 1 : -1);
      if (next < 0) searchEl?.focus();
      else buttons[next]?.focus();
    }
  }

  function launch(item: DockAppDef) {
    onClose();
    onOpenApp(item.app, item.title, item.payload, item.multi);
  }
</script>

<svelte:window onkeydown={handleKey} />

{#if open}
  <div class="wsm-layer">
    <button type="button" class="wsm-backdrop" aria-label="Close Start menu" tabindex="-1" onclick={onClose}></button>
    <div class="wsm-panel" role="dialog" aria-modal="true" aria-label="Start menu" bind:this={panel}>
      <div class="wsm-search">
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
          <circle cx="9" cy="9" r="5.5" />
          <path d="M13.5 13.5 17 17" stroke-linecap="round" />
        </svg>
        <input bind:this={searchEl} type="search" bind:value={query} placeholder="Search apps"
          aria-label="Search apps" autocomplete="off" spellcheck={false} />
      </div>
      <div class="wsm-section-bar">
        <h2>{heading}</h2>
        <div class="wsm-actions">
          <button type="button" onclick={() => { onClose(); onOpenRun(); }}>Run...</button>
          <button type="button" onclick={() => {
            if (trimmed) { query = ""; searchEl?.focus(); }
            else showAllApps = !showAllApps;
          }}>
            {trimmed ? "Clear search" : showAllApps ? "Back to Pinned" : "All apps"}
          </button>
        </div>
      </div>
      <div class="wsm-apps" class:list={listMode} role="group" aria-label={trimmed ? heading : heading === "Pinned" ? "Pinned apps" : heading}>
        {#each entries as item (item.app)}
          <button type="button" class="wsm-app" title={item.title} onclick={() => launch(item)}>
            <span class="wsm-icon"><AppSquircleIcon app={item.app} chrome="windows" /></span>
            <span>{item.title}</span>
          </button>
        {:else}
          <p class="wsm-empty" role="status">{trimmed ? "No matching apps" : "No pinned apps"}</p>
        {/each}
      </div>
      <footer class="wsm-footer">
        <div class="wsm-user">
          <span class="wsm-avatar" aria-hidden="true">{(role ?? "U").slice(0, 1).toUpperCase()}</span>
          <div>MSO Workspace<small>{role ?? "Signed out"}</small></div>
        </div>
        <div class="wsm-actions">
          <button type="button" onclick={() => { onClose(); onOpenApp("settings", "Settings"); }}>Settings</button>
          <button type="button" onclick={() => { onClose(); onLock(); }}>Lock</button>
          {#if authenticated}
            <button type="button" disabled={signingOut} onclick={() => { onClose(); onSignOut(); }}>
              {signingOut ? "Signing out..." : "Sign out"}
            </button>
          {/if}
        </div>
      </footer>
    </div>
  </div>
{/if}
