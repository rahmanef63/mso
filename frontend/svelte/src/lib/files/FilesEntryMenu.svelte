<script lang="ts">
  import { touchGlyphs } from "./files-touch-glyphs.ts";
  import FilesPopover from "./FilesPopover.svelte";
  import { buildRawFileUrl } from "./files-extended-api.ts";
  import { joinFsPath } from "./files-path-utils.ts";
  import type { FsEntryMeta } from "./files-api.ts";

  let {
    entry,
    dirPath,
    busy,
    open,
    onToggle, selection,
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
    selection?: { checked: boolean; toggle: () => void };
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

{#snippet actionLabel(icon: keyof typeof touchGlyphs, label: string)}
  <svg class="entry-action-glyph" display="none" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={touchGlyphs[icon]} /></svg>
  <span>{label}</span>
{/snippet}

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
      <div class="entry-quick touch-quick">
        <button type="button" onclick={onOpen}>{@render actionLabel("jump", "Open")}</button>
        {#if entry.kind === "file"}
          <button type="button" onclick={onPreview}>{@render actionLabel("preview", "Preview")}</button>
        {/if}
        <button type="button" onclick={onRename}>{@render actionLabel("rename", "Rename")}</button>
        {#if entry.kind === "dir"}
          <button type="button" onclick={onCopyPath}>{@render actionLabel("copy", "Copy path")}</button>
        {/if}
      </div>
      <hr class="entry-separator" />
      {#if entry.kind !== "dir"}
        <button type="button" onclick={onCopyPath}>{@render actionLabel("copy", "Copy path")}</button>
      {/if}
      {#if entry.kind === "file"}
        <a
          href={downloadHref}
          download={entry.name}
        >
          {@render actionLabel("shelf", "Download")}
        </a>
      {/if}
      {#if selection}
        <button type="button" aria-pressed={selection.checked} onclick={selection.toggle}>{@render actionLabel("select", selection.checked ? "Deselect" : "Select")}</button>
      {/if}
      <button type="button" onclick={onZip}>{@render actionLabel("zip", "Download as Zip")}</button>
      <hr class="entry-separator" />
      <button type="button" class="danger" data-delete-entry={entry.name} onclick={onDelete}>{@render actionLabel("delete", "Delete")}</button>
    </FilesPopover>
  {/if}
</div>

<style>
  .entry-quick { display: contents; }
  .entry-separator { display: none; }
  :global(:is(.is-ios-files, .is-finder)) .entry-separator { display: block; }
</style>
