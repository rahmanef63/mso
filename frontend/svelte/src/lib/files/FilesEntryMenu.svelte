<script lang="ts">
  import FilesPopover from "./FilesPopover.svelte";
  import { buildRawFileUrl } from "./files-extended-api.ts";
  import { joinFsPath } from "./files-path-utils.ts";
  import type { FsEntryMeta } from "./files-api.ts";

  let {
    entry,
    dirPath,
    busy,
    open,
    onToggle,
    onClose,
    onOpen,
    onPreview,
    onRename,
    onCopyPath,
    onZip,
    onDelete,
  }: {
    entry: FsEntryMeta;
    dirPath: string;
    busy: boolean;
    open: boolean;
    onToggle: () => void;
    onClose: () => void;
    onOpen: () => void;
    onPreview: () => void;
    onRename: () => void;
    onCopyPath: () => void;
    onZip: () => void;
    onDelete: () => void;
  } = $props();

  let fullPath = $derived(joinFsPath(dirPath, entry.name));
  let downloadHref = $derived(entry.kind === "file" ? buildRawFileUrl(fullPath) : "");

</script>

<div class="entry-menu-wrap">
  <button
    type="button"
    class="entry-menu-btn"
    disabled={busy}
    title={`Actions for ${entry.name}`}
    aria-expanded={open}
    aria-label={`Actions for ${entry.name}`}
    data-entry-menu={entry.name}
    onclick={(e) => { e.stopPropagation(); onToggle(); }}
  >
    <svg viewBox="0 0 24 24" fill="currentColor" width="18" height="18" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>
  </button>

  {#if open}
    <FilesPopover {onClose} label={`Actions menu for ${entry.name}`}>
      <button type="button" onclick={onOpen}>Open</button>
      {#if entry.kind === "file"}
        <button type="button" onclick={onPreview}>Preview</button>
      {/if}
      <button type="button" onclick={onRename}>Rename</button>
      <button type="button" onclick={onCopyPath}>Copy path</button>
      {#if entry.kind === "file"}
        <a
          href={downloadHref}
          download={entry.name}
        >
          Download
        </a>
      {/if}
      <button type="button" onclick={onZip}>Download as Zip</button>
      <button type="button" class="danger" data-delete-entry={entry.name} onclick={onDelete}>Delete</button>
    </FilesPopover>
  {/if}
</div>
