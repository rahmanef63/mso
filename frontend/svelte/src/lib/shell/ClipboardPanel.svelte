<script lang="ts">
  import UtilityIcon from "./UtilityIcon.svelte";
  import {
    CLIPBOARD_HARD_MAX, SNIPPET_MAX_CHARS,
    filterClipboardItems,
    getSharedClipboardStore,
    type ClipboardItem,
    type ClipboardStore,
  } from "./clipboard-store.ts";

  let { store }: { store?: ClipboardStore } = $props();

  let activeStore = $derived(store ?? getSharedClipboardStore());
  let view = $state({
    items: [] as readonly ClipboardItem[],
    draft: "",
    query: "",
    statusText: "",
    statusTone: "" as "" | "ok" | "error",
  });

  let confirming = $state(false);
  let filtered = $derived(filterClipboardItems(view.items, view.query));

  $effect(() => {
    const target = activeStore;
    return target.subscribe((next) => {
      confirming = false;
      view.items = next;
    });
  });

  function setStatus(text: string, tone: "ok" | "error") {
    view.statusText = text;
    view.statusTone = tone;
  }

  function handleAdd(event: SubmitEvent) {
    event.preventDefault();
    const raw = view.draft;
    if (raw.length > SNIPPET_MAX_CHARS) {
      setStatus(`This snippet exceeds ${SNIPPET_MAX_CHARS.toLocaleString()} characters. Split it before saving.`, "error");
      return;
    }
    if (!raw.trim()) {
      setStatus("Enter text before adding a snippet.", "error");
      return;
    }
    const hadTopSame = view.items.length > 0 && view.items[0].text === raw;
    activeStore.add(raw);
    view.draft = "";
    view.query = "";
    setStatus(
      hadTopSame ? "Snippet already matches the latest entry." : "Snippet saved to clipboard history.",
      "ok",
    );
  }

  async function handleCopy(item: ClipboardItem) {
    if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
      setStatus("Clipboard API is unavailable in this browser context.", "error");
      return;
    }
    try {
      await navigator.clipboard.writeText(item.text);
      setStatus("Copied snippet to system clipboard.", "ok");
    } catch {
      setStatus("Could not copy snippet. Check browser clipboard permissions.", "error");
    }
  }

  function handleRemove(id: string) {
    if (activeStore.remove(id)) {
      setStatus("Removed snippet from clipboard history.", "ok");
    }
  }

  function handleClearAll() {
    if (view.items.length === 0) return;
    activeStore.clear();
    view.query = "";
    setStatus("Cleared all clipboard snippets.", "ok");
  }
</script>

<div class="utility-panel">
  <form onsubmit={handleAdd}>
    <label class="utility-heading" for="clipboard-snippet-input">New snippet
      {#if view.draft.length > 1000}<small>{view.draft.length.toLocaleString()} / {SNIPPET_MAX_CHARS.toLocaleString()}</small>{/if}
    </label>
    <div class="composer">
      <textarea id="clipboard-snippet-input" rows="3" placeholder="Paste or type text" bind:value={view.draft}
        onkeydown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }
        }}></textarea>
      <div class="compose-actions">
        {#if view.draft}
          <button type="button" onclick={() => { view.draft = ""; }}>Clear input</button>
        {/if}
        <button type="submit" class="primary" disabled={!view.draft.trim()}>Add snippet</button>
      </div>
    </div>
  </form>
  <p class="utility-caption privacy"><UtilityIcon name="lock" size={16} />Signing out clears this history. Avoid saving passwords or API keys.</p>

  {#if view.statusText}
    <p class="feedback" class:ok={view.statusTone === "ok"} class:error={view.statusTone === "error"} role="status">
      {view.statusText}
    </p>
  {/if}

  {#if view.items.length || view.query}
    <header class="utility-toolbar">
      <h2>History <span class="utility-caption">{view.items.length} / {CLIPBOARD_HARD_MAX}</span></h2>
      {#if confirming}
        <div class="actions">
          <button type="button" onclick={() => { confirming = false; }}>Cancel</button>
          <button type="button" class="danger" onclick={handleClearAll}>Confirm clear all ({view.items.length})</button>
        </div>
      {:else if view.items.length}
        <button type="button" onclick={() => { confirming = true; }}>Clear all</button>
      {/if}
    </header>
    <label class="utility-search">
      <UtilityIcon name="search" size={16} />
      <input type="search" aria-label="Search snippets" placeholder="Search snippets" bind:value={view.query} />
    </label>
    <ul class="utility-group" aria-label="Saved clipboard snippets">
      {#each filtered as item (item.id)}
        <li>
          <pre>{item.text}</pre>
          <footer class="utility-toolbar">
            <span class="utility-caption">{item.text.length.toLocaleString()} chars</span>
            <div class="actions">
              <button type="button" onclick={() => void handleCopy(item)}>Copy</button>
              <button type="button" class="utility-icon" aria-label="Remove" title="Remove" onclick={() => handleRemove(item.id)}>
                <UtilityIcon name="trash" />
              </button>
            </div>
          </footer>
        </li>
      {:else}
        <li>No matching snippets. <button onclick={() => { view.query = ""; }}>Clear search</button></li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .composer {
    display: grid;
    border: var(--feature-rule);
    border-radius: var(--feature-panel-radius);
    background: var(--feature-panel);
    padding: 0.5rem;
    gap: 0.5rem;
  }
  .composer:focus-within { border-color: var(--accent); }
  .composer textarea {
    box-sizing: border-box;
    width: 100%;
    background: transparent;
    color: var(--text);
    font: inherit;
    padding: 0.375rem;
    border: 0;
    resize: vertical;
  }
  .compose-actions { display: flex; flex-wrap: wrap; justify-content: end; gap: 0.5rem; }
  .privacy { display: flex; align-items: start; gap: 0.5rem; }
  .privacy :global(svg) { flex-shrink: 0; }
  li { padding: var(--feature-gap); }
  pre { margin: 0 0 0.5rem; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 12rem; overflow: auto; }
</style>
