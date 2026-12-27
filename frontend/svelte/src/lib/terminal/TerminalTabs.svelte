<script lang="ts">
  // Tab strip: select, rename (inline, no prompt), close, and add. Closing the
  // last tab reopens a fresh one, so the workspace is never empty.
  import { MAX_TABS, type Tab } from "./term-tabs";
  import { tick } from "svelte";

  let {
    uid,
    tabs,
    activeId,
    statuses = {},
    onselect,
    onadd,
    onclose,
    onrename,
  }: {
    uid: string;
    tabs: Tab[];
    activeId: number;
    statuses?: Record<number, string>;
    onselect: (id: number) => void;
    onadd: () => void;
    onclose: (id: number) => void;
    onrename: (id: number, title: string) => void;
  } = $props();

  let activeTab = $derived(tabs.find(tab => tab.id === activeId));
  let editingId = $state<number | null>(null);
  let draft = $state("");

  let strip: HTMLDivElement;
  async function startRename(tab: Tab) {
    editingId = tab.id;
    draft = tab.title;
    await tick();
    strip.querySelector<HTMLInputElement>(".rename")?.select();
  }

  function navigate(event: KeyboardEvent, tab: Tab) {
    if (event.key === "Delete") {
      event.preventDefault();
      onclose(tab.id);
      void tick().then(() => strip?.querySelector<HTMLButtonElement>(".selected .tab-select")?.focus());
      return;
    }
    if (event.key === "F2") { event.preventDefault(); void startRename(tab); return; }
    const idx = tabs.indexOf(tab);
    const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1
      : event.key === "ArrowLeft" ? (idx + tabs.length - 1) % tabs.length
      : event.key === "ArrowRight" ? (idx + 1) % tabs.length : -1;
    if (next < 0) return;
    event.preventDefault();
    onselect(tabs[next].id);
    void tick().then(() => strip?.querySelector<HTMLButtonElement>(".selected .tab-select")?.focus());
  }

  $effect(() => {
    // Renaming and closing a neighbour change the geometry even if the selected ID stays the same.
    const current = editingId ?? activeId;
    const title = tabs.find(tab => tab.id === current)?.title;
    if (!title) return;
    void tick().then(() => {
      const tab = strip?.querySelector<HTMLElement>('[data-tab-id="' + current + '"]');
      tab?.scrollIntoView({ inline: "nearest", block: "nearest" });
    });
  });

  function commit() {
    if (editingId === null) return;
    onrename(editingId, draft);
    editingId = null;
  }

  function cancel() {
    editingId = null;
    draft = "";
  }
</script>

<div class="tabstrip">
  <div class="terminal-tabs" bind:this={strip} role="tablist" aria-label="Terminal windows">
    {#each tabs as tab (tab.id)}
      <div class="tab" data-tab-id={tab.id} class:selected={tab.id === activeId}>
        {#if editingId === tab.id}
          <input
            aria-label="Window name"
            class="rename"
            bind:value={draft}
            onkeydown={(event) => {
              if (event.key === "Enter") { event.preventDefault(); commit(); }
              else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); cancel(); }
              else return;
              void tick().then(() => strip.querySelector<HTMLButtonElement>(".selected .tab-select")?.focus());
            }}
            onblur={commit}
            autocomplete="off"
            maxlength="40"
          />
        {:else}
          <button
            type="button"
            role="tab"
            id={uid + "-tab-" + tab.id}
            aria-controls={uid + "-pane-" + tab.id}
            class="tab-select"
            aria-selected={tab.id === activeId}
            tabindex={tab.id === activeId ? 0 : -1}
            onkeydown={(event) => navigate(event, tab)}
            onclick={() => onselect(tab.id)}
            onauxclick={(event) => { if (event.button === 1) onclose(tab.id); }}
            ondblclick={() => startRename(tab)}
            title={`${tab.title}. Double click or press F2 to rename`}
          >
            <span class="dot" data-state={statuses[tab.id] ?? "disconnected"} aria-hidden="true"></span>
            <span class="label">{tab.title}</span>
          </button>
        {/if}
      </div>
    {/each}
  </div>
  {#if activeTab}
    <button type="button" class="tab-x" aria-label={`Close tab ${activeTab.title}`}
      title={`Close tab ${activeTab.title} (Delete)`} onclick={() => onclose(activeId)}>×</button>
  {/if}
  <button
    type="button"
    class="add"
    aria-label="New terminal window"
    title={tabs.length >= MAX_TABS ? `Maximum ${MAX_TABS} windows` : "New window"}
    disabled={tabs.length >= MAX_TABS}
    onclick={onadd}
  >+</button>
</div>

<style>
  .tabstrip {
    display: flex; align-items: stretch; gap: 0; flex-shrink: 0;
    min-width: 0; border-bottom: 1px solid var(--border);
    background: var(--panel-solid);
  }
  .terminal-tabs {
    display: flex; flex: 1 1 auto; min-width: 0; overflow-x: auto; scrollbar-width: thin;
    overscroll-behavior-inline: contain;
  }
  .tab {
    display: flex; align-items: center; flex: 0 0 auto; gap: 0.125rem;
    max-width: 12rem; min-width: 0; border: 0;
    border-bottom: 2px solid transparent; background: transparent;
  }
  .tab.selected { background: var(--fill); border-bottom-color: var(--accent); }
  .tab-select {
    display: flex; align-items: center; gap: 0.375rem; flex: 1 1 auto; min-width: 0;
    min-height: 2.25rem; padding: 0 0.5rem; border: 0; background: transparent;
    color: inherit; cursor: pointer; text-align: left;
  }
  .label { font-size: 0.75rem; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dot { width: 0.5rem; height: 0.5rem; border-radius: 999px; flex: 0 0 auto; background: var(--muted); }
  .dot[data-state="connected"] { background: var(--ok); }
  .dot[data-state="connecting"] { background: var(--warn); }
  .dot[data-state="error"] { background: var(--danger); }
  .tab-x {
    flex: 0 0 auto; min-width: 1.75rem; min-height: 2.25rem; padding: 0 0.25rem; border: 0;
    background: transparent; color: var(--muted); cursor: pointer; font-size: 1rem; line-height: 1;
  }
  .tab-x:hover { color: var(--text); }
  .rename { width: 7rem; min-height: 2.25rem; margin: 0 0.25rem; font-size: 0.75rem; }
  .add {
    flex: 0 0 auto; min-width: 2.25rem; min-height: 2.25rem; padding: 0 0.5rem; border: 0;
    background: transparent; color: var(--muted); cursor: pointer; font-size: 1.125rem;
  }
  .add:hover:not(:disabled) { color: var(--text); border-color: var(--accent); }
  .add:disabled { opacity: 0.5; cursor: not-allowed; }
  @container feature (max-width: 40rem) {
    .tab-select, .tab-x, .add { min-height: var(--ui-control-height); }
    .tab-x, .add { min-width: var(--ui-control-height); }
  }
  @media (pointer: coarse) {
    .tab-select, .tab-x, .add { min-height: max(2.75rem, var(--ui-control-height)); }
    .tab-x, .add { min-width: max(2.75rem, var(--ui-control-height)); }
  }
</style>
