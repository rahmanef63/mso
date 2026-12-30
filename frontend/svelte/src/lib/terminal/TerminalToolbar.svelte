<script lang="ts">
  // Toolbar: scrollback search with match count, clear, copy, font size and the
  // quick snippet menu. Snippets only fill the input; nothing runs automatically.
  import { matchLabel } from "./term-search";
  import { SNIPPETS } from "./term-snippets";

  let {
    matchCount = 0,
    activeMatch = -1,
    canClear = false,
    canCopy = false,
    canType = false,
    fontSize = 13,
    onsearch,
    onstep,
    onclear,
    oncopy,
    onfontstep,
    onsnippet,
    connected = false,
    ondisconnect,
  }: {
    matchCount?: number;
    activeMatch?: number;
    canClear?: boolean;
    canCopy?: boolean;
    canType?: boolean;
    fontSize?: number;
    onsearch: (query: string) => void;
    onstep: (delta: -1 | 1) => void;
    onclear: () => void;
    oncopy: () => void;
    onfontstep: (delta: -1 | 1) => void;
    onsnippet: (command: string) => void;
    connected?: boolean;
    ondisconnect: () => void;
  } = $props();

  let toolsOpen = $state(false);
  let toggle: HTMLButtonElement;
  let toolbar: HTMLDivElement;

  let query = $state("");
  let menuOpen = $state(false);
  let menuWrap = $state<HTMLDivElement | undefined>(undefined);
  let triggerEl = $state<HTMLButtonElement | undefined>(undefined);

  function updateQuery(next: string) {
    query = next;
    onsearch(next);
  }

  function closeMenu(refocus: boolean) {
    menuOpen = false;
    if (refocus) triggerEl?.focus();
  }

  function pick(id: string) {
    const snippet = SNIPPETS.find((item) => item.id === id);
    closeMenu(true);
    if (snippet) onsnippet(snippet.command);
  }

  function onEscape(event: KeyboardEvent) {
    if (event.key !== "Escape" || !toolbar.contains(event.target as Node)) return;
    if (menuOpen) closeMenu(true);
    else if (toolsOpen) { toolsOpen = false; toggle.focus(); }
    else return;
    event.preventDefault();
  }

  // Outside click closes the menu without stealing focus back from the target.
  function onDocPointer(event: PointerEvent) {
    if (!menuWrap?.contains(event.target as Node)) closeMenu(false);
    if (!toolbar.contains(event.target as Node)) toolsOpen = false;
  }

  $effect(() => {
    if (!menuOpen && !toolsOpen) return;
    document.addEventListener("pointerdown", onDocPointer);
    return () => document.removeEventListener("pointerdown", onDocPointer);
  });
</script>

<svelte:window onkeydown={onEscape} />
<div class="toolbar" bind:this={toolbar} class:tools-open={toolsOpen} role="group" aria-label="Terminal controls">
  <button type="button" bind:this={toggle} class="more" aria-expanded={toolsOpen} onclick={() => { toolsOpen = !toolsOpen; menuOpen = false; }}>
    <svg width="17" height="17" aria-hidden="true"><use href="#g-sliders" /></svg> Tools
  </button>
  <div class="extras">
  <div class="search">
    <input
      aria-label="Search scrollback"
      type="search"
      placeholder="Search output"
      bind:value={query}
      oninput={(event) => updateQuery(event.currentTarget.value)}
      onkeydown={(event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        onstep(event.shiftKey ? -1 : 1);
      }}
      autocomplete="off"
      spellcheck={false}
    />
    {#if query.trim()}
      <span class="count" role="status" aria-live="polite">{matchLabel(activeMatch, matchCount)}</span>
      <button type="button" class="icon" aria-label="Previous match" title="Previous match (Shift+Enter)"
        onclick={() => onstep(-1)}>Prev</button>
      <button type="button" class="icon" aria-label="Next match" title="Next match (Enter)"
        onclick={() => onstep(1)}>Next</button>
    {/if}
  </div>
  <div class="group">
    {#if canType}<button type="button" disabled={!canClear} onclick={() => { updateQuery(""); onclear(); }}>Clear</button>{/if}
    <button type="button" disabled={!canCopy} title="Copy all output" onclick={oncopy}>Copy</button>
    {#if connected}
      <button type="button" onclick={ondisconnect}>Disconnect</button>
    {/if}
  </div>
  <div class="group" role="group" aria-label="Font size">
    <button type="button" aria-label="Decrease font size" title="Decrease font size"
      onclick={() => onfontstep(-1)}>A-</button>
    <span class="size" aria-live="polite">{fontSize}px</span>
    <button type="button" aria-label="Increase font size" title="Increase font size"
      onclick={() => onfontstep(1)}>A+</button>
  </div>
  {#if canType}
  <div class="snippets" bind:this={menuWrap}>
    <button
      type="button"
      bind:this={triggerEl}
      aria-expanded={menuOpen}
      onclick={() => (menuOpen = !menuOpen)}
    >
      Snippets
    </button>
    {#if menuOpen}
      <ul class="menu" aria-label="Insert command">
        {#each SNIPPETS as snippet (snippet.id)}
          <li>
            <button type="button" class="menu-item" title={snippet.hint} onclick={() => pick(snippet.id)}>
              <span class="menu-label">{snippet.label}</span>
              <code class="menu-hint">{snippet.command}</code>
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
  {/if}
  </div>
</div>

<style>
  .toolbar {
    display: flex; flex-wrap: wrap; align-items: center; gap: 0.25rem;
    min-width: 0; position: relative;
  }
  .more { display: inline-flex; align-items: center; gap: 0.375rem; }
  .toolbar button { font-size: var(--feature-command-type); }
  @container feature (min-width: 61rem) {
    .toolbar .more { display: none; }
    .toolbar .extras { display: flex; }
    .toolbar .search { max-width: 22rem; }
  }
  .extras { display: none; flex-wrap: wrap; align-items: center; gap: 0.25rem; flex: 1 1 auto; min-width: 0; }
  .toolbar.tools-open .extras { display: flex; }
  .search { display: flex; align-items: center; gap: 0.375rem; flex: 1 1 12rem; min-width: 0; }
  .search input { flex: 1 1 8rem; min-width: 0; }
  .count { font-size: 0.75rem; color: var(--muted); white-space: nowrap; }
  .group { display: flex; align-items: center; gap: 0.25rem; }
  .size { font-size: 0.75rem; color: var(--muted); min-width: 2.5rem; text-align: center; }
  .snippets { position: relative; }
  .menu {
    position: absolute; right: 0; bottom: calc(100% + 0.25rem); z-index: 20;
    min-width: 14rem; max-width: min(20rem, 90vw); margin: 0; padding: 0.25rem;
    list-style: none; background: var(--panel-solid); border: 1px solid var(--border);
    max-height: 40dvh; overflow-y: auto; overscroll-behavior: contain;
    border-radius: var(--feature-panel-radius, 0.5rem); box-shadow: var(--shadow-pop);
  }
  .menu-item {
    display: grid; gap: 0.125rem; width: 100%; padding: 0.375rem 0.5rem; text-align: left;
    border: 0; border-radius: var(--command-radius); background: transparent; color: var(--text); cursor: pointer;
  }
  .menu-item:hover, .menu-item:focus-visible { background: var(--surface); }
  .menu-label { font-size: 0.8125rem; font-weight: 600; }
  .menu-hint { font-size: 0.75rem; color: var(--muted); overflow-wrap: anywhere; }
  @container feature (width < 61rem) {
    .search { flex: 1 1 100%; }
    .snippets { position: static; }
    .toolbar .snippets { width: 100%; }
    .menu { position: static; min-width: 0; max-height: none; max-width: 100%; box-shadow: none; }
  }
</style>
