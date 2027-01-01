<script lang="ts">
  import { tick } from "svelte";
  import type { PathCrumb } from "./FilesChromeHeader.svelte";
  let { path, pathSegments, busy, onNavigate, onCopyPath, ios = false, windowGrip = false }: {
    windowGrip?: boolean;
    ios?: boolean;
    path: string;
    pathSegments: readonly PathCrumb[];
    busy: boolean;
    onNavigate: (path: string) => void;
    onCopyPath: (path: string) => void;
  } = $props();

  let current = $derived(pathSegments.at(-1));
  let editing = $state(false);
  let value = $state("");
  let input = $state<HTMLInputElement>();
  let edit = $state<HTMLButtonElement>();

  export async function focusAddressBar() {
    value = path;
    editing = true;
    await tick();
    input?.select();
  }

  async function close() {
    editing = false;
    await tick();
    edit?.focus();
  }
</script>

{#snippet parents()}
  {#each pathSegments.slice(0, -1) as crumb (crumb.path)}
    <button class="file-command" type="button" title={crumb.path} data-drop-dir={crumb.path} disabled={busy} onclick={() => onNavigate(crumb.path)}>{crumb.label}</button>
    <span aria-hidden="true">/</span>
  {/each}
{/snippet}

{#if editing}
  <form class="files-location" onsubmit={(event) => {
    event.preventDefault();
    if (!value.trim()) return;
    onNavigate(value.trim());
    void close();
  }} onfocusout={(event) => {
    if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) editing = false;
  }}>
    <input type="text" bind:this={input} aria-label="Folder address" bind:value={value}
      onkeydown={(e) => { if (e.key === "Escape") { e.stopPropagation(); void close(); } }} />
    <button type="submit" class="file-command" disabled={busy || !value.trim()}>Go</button>
    <button type="button" class="file-command" title="Cancel" aria-label="Cancel" onclick={close}>×</button>
  </form>
{:else}
  <div class="files-location">
    <nav aria-label="Folder breadcrumbs" title={path} data-window-grip={windowGrip || undefined}>
      {#if windowGrip}
        <span class="finder-trail">
          {@render parents()}
          <span class="finder-trail-tail" aria-hidden="true">{pathSegments.length > 1 ? current?.label : path}</span>
        </span>
      {:else if ios && pathSegments.length > 1}
        <span class="touch-trail">{@render parents()}</span>
      {:else}
        {@render parents()}
      {/if}
      {#if current}<strong aria-current="location" title={path}>{current.label}</strong>{/if}
    </nav>
    <button type="button" class="file-command" title="Edit path" aria-label="Edit path" bind:this={edit} onclick={focusAddressBar}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 16 12-12 4 4-12 12H4zm10-10 4 4" /></svg>
    </button>
    {#if !windowGrip}
      <button type="button" class="file-command" title="Copy path" aria-label="Copy path" onclick={() => onCopyPath(path)}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect x="8" y="8" width="13" height="13" rx="2" /><path d="M5 16h-2V3h13v2" />
        </svg>
      </button>
    {/if}
  </div>
{/if}

<style>
  .files-location, nav { display: flex; min-width: 0; align-items: center; }
  .files-location { flex: 1 1 10rem; gap: .125rem; }
  nav { gap: .275rem; color: var(--muted); }
  .finder-trail { display: contents; }
  .finder-trail-tail { display: none; }
  nav :is(button.file-command, strong) {
    display: block;
    min-width: 0;
    max-width: 16rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  strong { color: var(--text); padding-inline-start: .25rem; }
  input { flex: 1; min-width: 0; font-family: var(--font-mono); }
  /* Keep the current folder legible when ancestors have long names. */
  :global(.finder-toolbar) nav {
    flex: 1;
    overflow-x: auto;
    overscroll-behavior-inline: contain;
    scrollbar-width: thin;
  }
  :global(.finder-toolbar) nav > strong {
    position: sticky;
    inset-inline-end: 0;
    background: var(--panel-solid);
    padding-inline: .375rem;
    font-size: 1rem;
    font-weight: 600;
    letter-spacing: -.015em;
    flex: 0 0 auto;
    max-width: 100%;
  }
  :global(.finder-toolbar) nav:focus-within > strong { position: static; }
  :global(.is-explorer) .files-location { border: var(--feature-rule); background: var(--panel-solid); border-radius: var(--ui-control-radius); }
  :global(.is-explorer) nav { flex: 1; }
  @container (max-width: 34rem) {
    nav > :is(span, button.file-command) { display: none; }
    nav { flex: 1; }
  }
</style>
