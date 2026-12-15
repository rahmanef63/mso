<script lang="ts">
  // Tab strip: select, rename (inline, no prompt), close, and add. Closing the
  // last tab reopens a fresh one, so the workspace is never empty.
  import { MAX_TABS, type Tab } from "./term-tabs";

  let {
    tabs,
    activeId,
    statuses = {},
    onselect,
    onadd,
    onclose,
    onrename,
  }: {
    tabs: Tab[];
    activeId: number;
    statuses?: Record<number, string>;
    onselect: (id: number) => void;
    onadd: () => void;
    onclose: (id: number) => void;
    onrename: (id: number, title: string) => void;
  } = $props();

  let editingId = $state<number | null>(null);
  let draft = $state("");

  function startRename(tab: Tab) {
    editingId = tab.id;
    draft = tab.title;
  }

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

<div class="tabstrip" role="tablist" aria-label="Terminal windows">
  {#each tabs as tab (tab.id)}
    <div class="tab" class:selected={tab.id === activeId}>
      {#if editingId === tab.id}
        <label class="sr-only" for="term-tab-name">Window name</label>
        <input
          id="term-tab-name"
          class="rename"
          bind:value={draft}
          onkeydown={(event) => {
            if (event.key === "Enter") { event.preventDefault(); commit(); }
            else if (event.key === "Escape") { event.preventDefault(); cancel(); }
          }}
          onblur={commit}
          autocomplete="off"
          maxlength="40"
        />
      {:else}
        <button
          type="button"
          role="tab"
          class="tab-select"
          aria-selected={tab.id === activeId}
          onclick={() => onselect(tab.id)}
          ondblclick={() => startRename(tab)}
          title={`${tab.title}. Double click to rename`}
        >
          <span class="dot" data-state={statuses[tab.id] ?? "disconnected"} aria-hidden="true"></span>
          <span class="label">{tab.title}</span>
        </button>
        <button type="button" class="tab-x" aria-label={`Close ${tab.title}`} title="Close window"
          onclick={() => onclose(tab.id)}>×</button>
      {/if}
    </div>
  {/each}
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
    display: flex; align-items: stretch; gap: 0; overflow-x: auto;
    min-width: 0; scrollbar-width: thin; border-bottom: 1px solid var(--border);
    background: var(--panel-solid);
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
    .tab-select, .tab-x, .add { min-height: 2.75rem; }
    .tab-x, .add { min-width: 2.75rem; }
  }
</style>
