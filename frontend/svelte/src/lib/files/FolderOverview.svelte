<script lang="ts">
  import "./FolderNavigation.css";
  import type { FsRoot } from "./files-api.ts";
  import type { FilesPresentation } from "../shell/shell-design.ts";
  import ExplorerQuickAccess from "./ExplorerQuickAccess.svelte";

  let {
    variant, folderTitle, path, roots, empty, hasEntries, onCopy, onNavigate,
    filterText = $bindable(), showHidden = $bindable(),
  }: {
    variant: FilesPresentation;
    folderTitle: string;
    path: string;
    roots: readonly FsRoot[];
    empty: boolean;
    hasEntries: boolean;
    onCopy: (path: string) => void;
    onNavigate: (path: string) => void;
    filterText: string;
    showHidden: boolean;
  } = $props();
</script>

{#if variant === "finder" || variant === "explorer"}
  <div class="folder-context">
    <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#g-folder-fill" /></svg>
    <strong title={path}>{folderTitle}</strong>
    <button type="button" title={path} onclick={() => void onCopy(path)}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
        <rect x="8" y="8" width="13" height="13" rx="2" /><path d="M5 16h-2V3h13v2" />
      </svg>
      Copy path
    </button>
  </div>
{/if}
{#if variant === "explorer"}<ExplorerQuickAccess roots={roots} currentPath={path} onNavigate={onNavigate} />{/if}
{#if empty}
  <div class="folder-empty">
    <p class="empty-msg">{filterText.trim() || !showHidden ? "No matching files in this folder." : "This directory is empty."}</p>
    {#if filterText.trim()}
      <button type="button" onclick={() => { filterText = ""; }}>Clear search</button>
    {:else if !showHidden && hasEntries}
      <button type="button" onclick={() => { showHidden = true; }}>Show hidden files</button>
    {/if}
  </div>
{/if}
