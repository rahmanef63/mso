import { tick, untrack } from "svelte";
import type { FsEntryMeta } from "./files-api.ts";
import type { BranchRow } from "./files-branches.ts";
import { joinFsPath } from "./files-path-utils.ts";
import { thumbnailFolder } from "./FileThumbnail.svelte";
import {
  LIST_WINDOW_THRESHOLD, isScrolledToBottom, rebaseToPitch, scrollMetrics, scrollToBottom, scrollToListRow,
  visibleRange, watchScroll,
  type ScrollMetrics,
} from "./files-window.ts";

// All list variants keep the same virtual window. Finder can additionally
// reveal a descendant by its absolute position and exact path.
export function listViewport(element: () => HTMLUListElement | undefined, items: () => readonly FsEntryMeta[],
  projected: () => BranchRow[] | null, path: () => string) {
  const entries = $derived(items());
  const rows = $derived(projected());
  const dirPath = $derived(path());
  const listEl = $derived(element());
  // Row height fallback for the list before the first row is measured.
  const ROW_H_FALLBACK = 38;

  let folder = $derived(thumbnailFolder(dirPath));
  let rowH = $state(ROW_H_FALLBACK);
  let metrics = $state<ScrollMetrics>({ scrollTop: 0, viewportH: 0 });
  const count = $derived(rows?.length ?? entries.length);
  const windowed = $derived(count > LIST_WINDOW_THRESHOLD);
  const range = $derived(windowed
    ? visibleRange({ scrollTop: metrics.scrollTop, viewportH: metrics.viewportH, rowH, count })
    : { start: 0, end: count, offsetTop: 0, totalHeight: 0 });
  // Keep the flat path cheap. Allocate metadata only for mounted entries until a folder opens.
  const mounted = $derived(rows?.slice(range.start, range.end) ?? entries.slice(range.start, range.end)
    .map(entry => ({ entry, depth: 0, parentPath: dirPath, fullPath: joinFsPath(dirPath, entry.name), folder })));

  let padTop = $derived(windowed ? range.start * rowH : 0);
  let padBottom = $derived(windowed ? Math.max(0, range.totalHeight - range.end * rowH) : 0);

  function sync() {
    const el = listEl;
    if (!el) return;
    const rows = el.querySelectorAll(".entry-item");
    const pinnedToBottom = isScrolledToBottom(el);
    if (rows.length >= 2) {
      const first = rows[0].getBoundingClientRect().top;
      const last = rows[rows.length - 1].getBoundingClientRect().top;
      const measured = (last - first) / (rows.length - 1);
      if (measured > 0 && Math.abs(measured - rowH) > 0.5) {
        rebaseToPitch(el, rowH, measured);
        rowH = measured;
      }
    }
    metrics = scrollMetrics(el);
    if (pinnedToBottom) scrollToBottom(el);
  }

  $effect(() => {
    void count;
    void entries;
    if (!windowed || !listEl) return;
    return watchScroll(listEl, () => untrack(sync));
  });

  async function focus(fullPath: string, index: number) {
    const list = listEl;
    if (!list) return;
    const from = document.activeElement;
    if (windowed && (index < range.start || index >= range.end)) {
      scrollToListRow(list, index, rowH);
      sync();
    }
    await tick();
    if (!list.isConnected || list.closest('[data-focused="false"]')) return;
    if (document.activeElement !== from && document.activeElement !== document.body) return;
    const item = [...list.children].find(el => el.getAttribute("data-finder-path") === fullPath);
    const button = item?.querySelector<HTMLButtonElement>(".entry-row");
    button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  return {
    get windowed() { return windowed; },
    get start() { return range.start; },
    get mounted() { return mounted; },
    get padTop() { return padTop; },
    get padBottom() { return padBottom; },
    focus,
  };
}
