<script lang="ts">
  import { tick, untrack } from "svelte";
  import { getWinState, setWinState, deleteWinStateKey } from "./window-feature-state.ts";
  import UtilityIcon from "./UtilityIcon.svelte";
  import {
    CLIPBOARD_HARD_MAX, SNIPPET_MAX_CHARS,
    filterClipboardItems,
    getSharedClipboardStore,
    type ClipboardItem,
    type ClipboardStore,
  } from "./clipboard-store.ts";

  let { store, winId }: { store?: ClipboardStore; winId?: string } = $props();
  const draftKey = "clipboard.draft";

  let activeStore = $derived(store ?? getSharedClipboardStore());
  let view = $state({
    items: [] as readonly ClipboardItem[],
    draft: untrack(() => getWinState<string>(winId, draftKey, "")),
    query: "",
    statusText: "",
    statusTone: "" as "" | "ok" | "error",
  });

  // Android Home unmounts the panel. Keep unsaved text only for this open window.
  $effect(() => {
    if (view.draft) setWinState(winId, draftKey, view.draft);
    else deleteWinStateKey(winId, draftKey);
  });

  let confirming = $state(false);
  let composer: HTMLTextAreaElement;
  let clearButton = $state<HTMLButtonElement>();
  let cancelClear = $state<HTMLButtonElement>();
  const snippetDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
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
    if (!activeStore.add(raw)) {
      setStatus("Could not save the snippet. Try again.", "error");
      return;
    }
    view.draft = "";
    view.query = "";
    composer.focus();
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

  async function toggleClear(next: boolean) {
    confirming = next;
    await tick();
    if (next) cancelClear?.focus();
    else clearButton?.focus();
  }

  function handleClearKey(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    void toggleClear(false);
  }

  function handleClearAll() {
    if (view.items.length === 0) return;
    activeStore.clear();
    view.query = "";
    setStatus("Cleared all clipboard snippets.", "ok");
    composer.focus();
  }
</script>

<div class="utility-panel clipboard-panel">
  <form onsubmit={handleAdd}>
    <label class="utility-heading" for="clipboard-snippet-input">New snippet
      {#if view.draft.length > 1000}<small>{view.draft.length.toLocaleString()} / {SNIPPET_MAX_CHARS.toLocaleString()}</small>{/if}
    </label>
    <div class="composer">
      <textarea id="clipboard-snippet-input" rows="3" placeholder="Paste or type text" bind:value={view.draft} bind:this={composer}
        onkeydown={(event) => {
          if (!event.isComposing && (event.metaKey || event.ctrlKey) && event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }
        }}></textarea>
      <div class="compose-actions">
        <span class="utility-caption save-shortcut"><kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>Enter</kbd></span>
        {#if view.draft}
          <button type="button" onclick={() => { view.draft = ""; composer.focus(); }}>Clear input</button>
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

  <section class="history" aria-labelledby="clipboard-history">
    <h2 id="clipboard-history" class="utility-heading">
      History {#if view.items.length}<small>{view.items.length} / {CLIPBOARD_HARD_MAX}</small>{/if}
    </h2>
    {#if view.items.length || view.query}
      <div class="utility-toolbar history-actions">
        <label class="utility-search">
          <UtilityIcon name="search" size={16} />
          <input type="search" aria-label="Search snippets" placeholder="Search snippets" bind:value={view.query} />
        </label>
        {#if view.items.length && !confirming}
          <button type="button" bind:this={clearButton} onclick={() => toggleClear(true)}>Clear all</button>
        {/if}
      </div>

      {#if confirming}
        <div class="utility-toolbar feedback">
          <span>Clear the {view.items.length === 1 ? "saved snippet" : `${view.items.length} saved snippets`}?</span>
          <div class="actions">
            <button type="button" bind:this={cancelClear} onclick={() => toggleClear(false)} onkeydown={handleClearKey}>Cancel</button>
            <button type="button" class="danger" onclick={handleClearAll} onkeydown={handleClearKey}>Confirm clear all ({view.items.length})</button>
          </div>
        </div>
      {/if}

      {#if filtered.length}
        <ul class="utility-group" aria-label="Saved clipboard snippets">
          {#each filtered as item (item.id)}
            <li>
              <div class="snippet-content">
                <pre>{item.text}</pre>
                <time class="utility-caption" datetime={new Date(item.createdAt).toISOString()}>{snippetDate.format(item.createdAt)}</time>
              </div>
              <div class="actions">
                <button type="button" onclick={() => void handleCopy(item)}>Copy</button>
                <button type="button" class="utility-icon" aria-label="Remove snippet" title="Remove snippet" onclick={() => handleRemove(item.id)}>
                  <UtilityIcon name="trash" />
                </button>
              </div>
            </li>
          {/each}
        </ul>
      {:else}
        <p class="utility-caption" role="status">No matching snippets.</p>
        <button type="button" onclick={() => { view.query = ""; }}>Clear search</button>
      {/if}
    {:else}
      <p class="utility-caption">Saved snippets will appear here.</p>
    {/if}
  </section>
</div>

<style>
  .clipboard-panel { max-width: 49rem; margin-inline: auto; }
  .history { display: grid; gap: 0.5rem; min-width: 0; }
  .history .utility-heading { margin: 0; }
  .history-actions .utility-search { flex-basis: 10rem; }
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
  .compose-actions, .actions { display: flex; flex-wrap: wrap; justify-content: end; align-items: center; gap: 0.5rem; }
  .save-shortcut { margin-inline-end: auto; }
  .save-shortcut kbd { font-family: inherit; }
  @media (any-pointer: coarse) { .save-shortcut { display: none; } }
  .privacy { display: flex; align-items: start; gap: 0.5rem; }
  .privacy :global(svg) { flex-shrink: 0; }
  li {
    display: flex;
    flex-wrap: wrap;
    align-items: start;
    justify-content: space-between;
    gap: 0.5rem;
    padding: var(--feature-gap);
  }
  .snippet-content { flex: 1 1 11rem; min-width: 0; }
  li .actions { margin-inline-start: auto; }
  pre {
    margin: 0 0 0.375rem;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    max-height: 12rem;
    overflow: auto;
  }
</style>
