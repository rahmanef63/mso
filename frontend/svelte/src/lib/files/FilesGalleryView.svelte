<script lang="ts">
  import { tick } from "svelte";
  import { bytes } from "../format.ts";
  import FileThumbnail, { thumbnailFolder } from "./FileThumbnail.svelte";
  import type { FsEntryMeta } from "./files-api.ts";
  import { entryVisualFor } from "./files-icon-theme.ts";
  import { entryKindLabel, formatMtime } from "./files-meta.ts";
  import { joinFsPath } from "./files-path-utils.ts";
  import { LIST_WINDOW_THRESHOLD, visibleRange } from "./files-window.ts";
  import "./files-gallery.css";

  let {
    entries, dirPath, busy, selectedName, selectedNames, previewName,
    onSelectNames, onActivate, onPreview,
  }: {
    entries: readonly FsEntryMeta[];
    dirPath: string;
    busy: boolean;
    selectedName: string | null;
    selectedNames: ReadonlySet<string>;
    previewName: string | null;
    onSelectNames: (names: string[]) => void;
    onActivate: (entry: FsEntryMeta, event?: MouseEvent) => void;
    onPreview: (entry: FsEntryMeta) => void;
  } = $props();

  const pitch = 76;
  let strip = $state<HTMLDivElement>();
  let width = $state(0);
  let offset = $state(0);
  let folder = $derived(thumbnailFolder(dirPath));
  let active = $derived.by(() => {
    const cursor = entries.findIndex(entry => entry.name === selectedName);
    if (cursor >= 0) return cursor;
    const selected = entries.findIndex(entry => selectedNames.has(entry.name));
    if (selected >= 0) return selected;
    return Math.max(0, entries.findIndex(entry => entry.name === previewName));
  });
  let current = $derived(entries[active]);

  // Use the list's window along the horizontal axis. Keep the tab stop mounted offscreen.
  let mounted = $derived.by(() => {
    const count = entries.length;
    const { start, end } = count > LIST_WINDOW_THRESHOLD
      ? visibleRange({ scrollTop: offset, viewportH: width, rowH: pitch, count })
      : { start: 0, end: count };
    const indices = Array.from({ length: end - start }, (_, i) => start + i);
    if (active < start) indices.unshift(active);
    else if (active >= end && count) indices.push(active);
    return indices;
  });

  $effect(() => {
    if (!strip || !width || !current) return;
    const x = active * pitch;
    if (x < strip.scrollLeft) strip.scrollLeft = x;
    else if (x + pitch > strip.scrollLeft + width) strip.scrollLeft = x + pitch - width;
  });

  function open(entry: FsEntryMeta) {
    if (busy) return;
    if (entry.kind === "dir") onActivate(entry);
    else onPreview(entry);
  }

  function choose(entry: FsEntryMeta, event: MouseEvent) {
    if (busy) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey) onActivate(entry, event);
    else if (event.detail >= 2 && selectedName === entry.name) open(entry);
    else onSelectNames([entry.name]);
  }

  async function navigate(event: KeyboardEvent, index: number, inStrip = false) {
    if (busy || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
    if (inStrip && event.key === "Enter") {
      event.preventDefault();
      open(entries[index]);
      return;
    }
    let target: number;
    switch (event.key) {
      case "ArrowLeft": target = index - 1; break;
      case "ArrowRight": target = index + 1; break;
      case "Home": target = 0; break;
      case "End": target = entries.length - 1; break;
      default: return;
    }
    event.preventDefault();
    if (!entries[target]) return;
    onSelectNames([entries[target].name]);
    if (inStrip) {
      await tick();
      strip?.querySelector<HTMLButtonElement>('[aria-current="true"]')?.focus({ preventScroll: true });
    }
  }
</script>

{#snippet artwork(entry: FsEntryMeta, size: 512 | 96)}
  {@const visual = entryVisualFor(entry)}
  <span class="gallery-art" aria-hidden="true">
    {#if visual.kind === "image"}
      <FileThumbnail {folder} name={entry.name} {size}>
        <svg viewBox="0 0 24 24"><use href="#g-photo" /></svg>
      </FileThumbnail>
    {:else if visual.kind === "doc"}
      <span class="gallery-document" style:border-top-color={visual.color}>{visual.badge}</span>
    {:else if visual.kind === "folder"}
      <span class="grid-folder"></span>
    {:else}
      <svg viewBox="0 0 24 24">
        <use href={visual.kind === "audio" ? "#g-speaker" : "#g-play"} />
      </svg>
    {/if}
  </span>
{/snippet}

{#if current}
  <div class="files-gallery" data-view-mode="gallery" role="group" aria-label="Gallery" aria-busy={busy}>
    <button type="button" class="gallery-stage" disabled={busy} aria-label={"Open " + current.name}
      onclick={() => open(current)} onkeydown={event => navigate(event, active)}>
      {#key current.name}
        {@render artwork(current, 512)}
      {/key}
    </button>
    <div class="gallery-caption" aria-live="polite" aria-atomic="true">
      <strong title={current.name}>{current.name}</strong>
      <span>{entryKindLabel(current)}</span>
      {#if current.kind === "file"}<span>{bytes(current.size)}</span>{/if}
      {#if current.mtime}<span>{formatMtime(current.mtime)}</span>{/if}
      <span>{active + 1} / {entries.length}</span>
    </div>
    <div class="gallery-strip" role="group" aria-label="Gallery thumbnails" bind:this={strip}
      bind:clientWidth={width} onscroll={event => offset = event.currentTarget.scrollLeft}>
      <div class="gallery-track" style:width={entries.length * pitch + "px"}>
        {#each mounted as index (entries[index].name)}
          {@const entry = entries[index]}
          <button type="button" class="gallery-item" style:left={index * pitch + 4 + "px"}
            title={entry.name} aria-label={"Select " + entry.name} aria-pressed={selectedNames.has(entry.name)}
            aria-current={index === active ? "true" : undefined} tabindex={index === active ? 0 : -1}
            disabled={busy} draggable={!busy} data-drag-handle data-entry-open={entry.name} data-entry-row={entry.name}
            data-entry-dir={dirPath} data-entry-kind={entry.kind}
            data-drop-dir={entry.kind === "dir" ? joinFsPath(dirPath, entry.name) : undefined}
            onclick={event => choose(entry, event)} onkeydown={event => navigate(event, index, true)}>
            {@render artwork(entry, 96)}
          </button>
        {/each}
      </div>
    </div>
  </div>
{/if}
