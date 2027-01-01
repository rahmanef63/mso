<script lang="ts">
  import FilesFolderGlyph from "./FilesFolderGlyph.svelte";
  import type { FsEntryMeta } from "./files-api.ts";
  import { entryVisualFor } from "./files-icon-theme.ts";
  import { entryBadgeText } from "./files-meta.ts";
  import FileThumbnail, { type thumbnailFolder } from "./FileThumbnail.svelte";

  let { entry, folder, thumbnails }: {
    entry: FsEntryMeta;
    folder: ReturnType<typeof thumbnailFolder>;
    thumbnails: boolean;
  } = $props();
  const visual = $derived(entryVisualFor(entry));
</script>

{#if visual.kind === "folder"}
  {#if thumbnails}
    <FilesFolderGlyph />
  {:else}
    <svg class="folder-glyph" viewBox="0 0 24 24" aria-hidden="true"><use href="#g-folder-fill" /></svg>
  {/if}
{:else if thumbnails && visual.kind === "image"}
  <span class="list-thumbnail" aria-hidden="true">
    <FileThumbnail {folder} name={entry.name}>
      <span class="list-media-dot" style:background={visual.gradient}></span>
    </FileThumbnail>
  </span>
{:else if visual.kind === "image" || visual.kind === "audio" || visual.kind === "video"}
  <span class="list-media-dot" style:background={visual.gradient} aria-hidden="true"></span>
{:else}
  <span class="doc-card" aria-hidden="true">
    <span class="doc-card-ext" style:--badge-color={visual.color}>{visual.badge || entryBadgeText(entry)}</span>
  </span>
{/if}
<span class="entry-label">{entry.name}</span>
