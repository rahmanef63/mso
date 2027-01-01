<script lang="ts">
  import { tick } from "svelte";
  import type { FileTypeFilter } from "./files-entry-meta.ts";
  import "./FolderNavigation.css";
  import type { FsRoot } from "./files-api.ts";
  import type { FilesPresentation } from "../shell/shell-design.ts";
  import ExplorerQuickAccess from "./ExplorerQuickAccess.svelte";

  let {
    variant, path, roots, empty, hasEntries, onNavigate, onCreateFolder, busy = false,
    fileType = $bindable<FileTypeFilter>("all"), filterText = $bindable(), showHidden = $bindable(),
  }: {
    variant: FilesPresentation;
    path: string;
    roots: readonly FsRoot[];
    empty: boolean;
    hasEntries: boolean;
    onNavigate: (path: string) => void;
    onCreateFolder?: () => void;
    busy?: boolean;
    fileType?: FileTypeFilter; filterText: string;
    showHidden: boolean;
  } = $props();

  let filtered = $derived(Boolean(filterText.trim()) || fileType !== "all");
  let ios = $derived(variant === "ios-files");

  async function recover(event: MouseEvent) {
    const shell = event.currentTarget instanceof HTMLElement ? event.currentTarget.closest<HTMLElement>(".files-shell") : null;
    const reset = filtered;
    if (reset) {
      filterText = "";
      fileType = "all";
    } else showHidden = true;

    // Return the keyboard to this window's search. A tap should not reopen the keyboard.
    if (!shell || event.detail !== 0) return;
    await tick();
    const target = reset ? shell.querySelector<HTMLElement>(".folder-search input") : shell.querySelector<HTMLElement>(".entry-pane [data-entry-open]");
    (target ?? shell).focus({ preventScroll: true });
  }
</script>

{#if variant === "explorer"}<ExplorerQuickAccess roots={roots} currentPath={path} onNavigate={onNavigate} />{/if}
{#if empty}
  <div class="folder-empty">
    {#if ios}
      <div class="empty-message" role="status">
        {#if filtered}
          <h3>No results</h3>
          <p>Try another name.</p>
        {:else if hasEntries && !showHidden}
          <h3>No visible items</h3>
          <p>This folder only contains hidden items.</p>
        {:else}
          <h3>Empty folder</h3>
          <p>Add a file or folder.</p>
        {/if}
      </div>
    {:else}
      <p class="empty-msg">{!hasEntries ? "This folder is empty." : filtered ? "No matching items in this folder." : "This folder only contains hidden items."}</p>
    {/if}
    {#if filtered || (!showHidden && hasEntries)}
      <button type="button" class={ios ? "primary" : undefined} onclick={recover}
        aria-label={filtered ? "Clear filters" : undefined} title={filtered ? "Clear filters" : undefined}>
        {filtered ? ios ? "Clear" : "Clear filters" : "Show hidden files"}
      </button>
    {:else if ios && onCreateFolder && !hasEntries}
      <button type="button" class="primary" aria-haspopup="dialog" disabled={busy} onclick={onCreateFolder}>New folder</button>
    {/if}
  </div>
{/if}
