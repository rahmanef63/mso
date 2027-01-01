<script lang="ts">
  import { tick } from "svelte";
  import FilesTypeFilter from "./FilesTypeFilter.svelte";
  import type { FileTypeFilter } from "./files-entry-meta.ts";

  let { finder, ios, folderTitle, onPrimaryFocus, fileType = $bindable(), filterText = $bindable() }: {
    finder: boolean;
    ios: boolean;
    folderTitle: string;
    onPrimaryFocus?: () => void;
    fileType: FileTypeFilter;
    filterText: string;
  } = $props();

  let filter: HTMLInputElement;
  let editing = $state(false);
  let origin: HTMLElement | null = null;

  export function focusFilterInput() {
    filter.focus();
    filter.select();
  }

  function rememberOrigin(event: FocusEvent) {
    editing = true;
    const from = event.relatedTarget;
    if (from instanceof HTMLElement && from.closest(".folder-search") === filter.parentElement) return;
    origin = from instanceof HTMLElement && filter.closest(".files-shell")?.contains(from) ? from : null;
  }

  function checkFocus(event: FocusEvent) {
    const target = event.relatedTarget;
    if (!(target instanceof Node) || !filter?.parentElement?.contains(target)) editing = false;
  }

  function clear() {
    filterText = "";
    filter.focus({ preventScroll: true });
  }

  function endEditing() {
    const shell = filter.closest<HTMLElement>(".files-shell");
    const trigger = origin;
    origin = null;
    shell?.focus({ preventScroll: true });
    // The expanded field covers tablet view controls until the next layout flush.
    void tick().then(() => {
      if (trigger?.isConnected && document.activeElement === shell) trigger.focus({ preventScroll: true });
    });
  }

  function cancel() {
    filterText = "";
    endEditing();
  }

  function handleKey(event: KeyboardEvent) {
    if (ios && event.key === "Enter" && event.target === filter && !event.isComposing && !event.defaultPrevented) {
      event.preventDefault();
      endEditing();
      return;
    }
    if (event.key !== "Escape" || event.defaultPrevented) return;
    // Keep search dismissal local. A pending IME choice belongs to the editor.
    event.stopPropagation();
    if (event.isComposing) return;
    event.preventDefault();
    if (!event.repeat) cancel();
  }

  // WebKit may blur a search field before activating its adjacent button.
  function keepFocus(event: MouseEvent) {
    event.preventDefault();
  }
</script>

<div class="folder-search" class:editing={ios && editing} onfocusin={onPrimaryFocus} onfocusout={checkFocus}>
  {#if finder || ios}
    <svg class="finder-search-icon" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="10" cy="10" r="6.75"/><path d="m15 15 6 6"/>
    </svg>
  {/if}
  {#if ios}
    <svg class="finder-filter-icon" class:active={fileType !== "all"} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3 6h18M6 12h12M10 18h4"/>
    </svg>
  {/if}
  <input bind:this={filter} aria-label={onPrimaryFocus ? `Search primary folder · ${folderTitle}` : `Search ${folderTitle}`} type="search" bind:value={filterText}
    placeholder={onPrimaryFocus ? "Search primary" : "Search"} enterkeyhint="search" onfocus={rememberOrigin} onkeydown={handleKey} />
  {#if (ios || finder) && filterText}
    <button type="button" class="folder-clear" aria-label="Clear search" title="Clear search"
      onmousedown={keepFocus} onclick={clear} onkeydown={handleKey}>
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r="7.5" /><path d="m7.5 7.5 5 5m0-5-5 5"/>
      </svg>
    </button>
  {/if}
  {#if ios}
    <button type="button" class="folder-cancel" aria-label="Cancel search"
      onmousedown={keepFocus} onclick={cancel} onkeydown={handleKey}>Cancel</button>
  {/if}
  {#if !finder}<FilesTypeFilter bind:fileType />{/if}
</div>
