<script lang="ts">
  import type { Snippet } from "svelte";
  import FilesTypeFilter from "./FilesTypeFilter.svelte";
  import type { FileTypeFilter } from "./files-entry-meta.ts";
  import { touchGlyphs } from "./files-touch-glyphs.ts";

  let { path, onCopyPath, newFolder, fileType = $bindable() }: {
    path: string;
    onCopyPath: (path: string) => void;
    newFolder: Snippet<[boolean]>;
    fileType: FileTypeFilter;
  } = $props();
</script>

<div class="finder-actions" role="group" aria-label="Folder actions">
  <button type="button" class="file-command" title="Copy path" aria-label="Copy path" onclick={() => onCopyPath(path)}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d={touchGlyphs.copy}/></svg>
  </button>
  <span class="finder-filter" title="Filter by file type">
    <svg class={{ active: fileType !== "all" }} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3 6h18M6 12h12M10 18h4"/>
    </svg>
    <FilesTypeFilter bind:fileType />
  </span>
  {@render newFolder(true)}
</div>

<style>
  .finder-actions { display: flex; align-items: center; }
  .finder-filter { display: grid; place-items: center; }
  .finder-filter > svg { grid-area: 1 / 1; pointer-events: none; z-index: 1; }
  .finder-filter .active { color: var(--feature-action); }
  .finder-filter :global(select.folder-type) {
    grid-area: 1 / 1;
    width: var(--file-action);
    max-width: none;
    min-width: 0;
    background: transparent;
    border: 0;
    text-indent: -100vw;
    padding: 0;
    cursor: pointer;
    appearance: none;
  }
  .finder-filter :global(select:hover), .finder-filter .active + :global(select) { background: var(--fill); }
  @media (hover: hover) and (pointer: fine) {
    @container files-shell (min-width: 0px) {
      .finder-actions {
        --action-width: var(--file-action);
        background: var(--finder-pill);
        box-shadow: var(--finder-edge);
        padding-inline: 2px;
        border-radius: calc(var(--file-action) / 2);
        height: var(--file-action);
      }
      .finder-actions :global(button.file-command),
      .finder-actions .finder-filter :global(select.folder-type) {
        width: var(--action-width);
        min-width: var(--action-width);
        min-height: var(--file-action);
        border-radius: calc(var(--file-action) / 2);
      }
    }
    @container files-shell (width < 1050px) {
      .finder-actions { --action-width: 26px; }
    }
  }
</style>
