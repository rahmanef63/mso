// Windowed rendering primitives for the Files list. No dependency: a large
// directory mounts only the rows inside the scroll viewport plus a small
// overscan, and the rest of the scroll height is reserved as top/bottom padding
// on the list itself. Replaces the V1 `useViewportWindow` hook (removed with the
// React tree) with plain math plus one scroll watcher.

/** Rows rendered beyond the viewport, so a fast flick never shows a blank band. */
export const DEFAULT_OVERSCAN = 6;
/** Below this many entries the plain "render everything" path is cheaper. */
export const LIST_WINDOW_THRESHOLD = 200;

export type VisibleRange = {
  /** First mounted row index, inclusive. */
  start: number;
  /** Last mounted row index, exclusive, so callers can `slice(start, end)`. */
  end: number;
  /** Padding that must sit above the mounted slice, in px. */
  offsetTop: number;
  /** Full scroll height of every row, in px. */
  totalHeight: number;
};

/** Pure arithmetic for the windowed row slice. No DOM, no runes. */
export function visibleRange({
  scrollTop,
  viewportH,
  rowH,
  count,
  overscan = DEFAULT_OVERSCAN,
}: {
  scrollTop: number;
  viewportH: number;
  rowH: number;
  count: number;
  overscan?: number;
}): VisibleRange {
  if (!(count > 0) || !(rowH > 0)) return { start: 0, end: 0, offsetTop: 0, totalHeight: 0 };
  const top = Number.isFinite(scrollTop) ? Math.max(0, scrollTop) : 0;
  // A zero-height viewport (not laid out yet) still mounts one row, so the first
  // paint is never an empty list.
  const viewport = Math.max(Number.isFinite(viewportH) ? viewportH : 0, rowH);
  const pad = Math.max(0, Math.trunc(overscan) || 0);
  const first = Math.floor(top / rowH);
  const last = Math.ceil((top + viewport) / rowH);
  const start = Math.min(count, Math.max(0, first - pad));
  const end = Math.min(count, Math.max(start, last + pad));
  return { start, end, offsetTop: start * rowH, totalHeight: count * rowH };
}

export type ScrollMetrics = { scrollTop: number; viewportH: number };

/**
 * Scroll offset that keeps the row at `anchorIndex` visually where it was after
 * the row pitch changes from `oldRowH` to `newRowH`. Correcting the pitch resizes
 * the whole list, so a raw scrollTop would otherwise jump (or clamp to 0 when the
 * list shrinks under the user).
 */
export function rebaseScrollTop({
  scrollTop,
  oldRowH,
  newRowH,
  anchorIndex,
}: {
  scrollTop: number;
  oldRowH: number;
  newRowH: number;
  anchorIndex: number;
}): number {
  const base = Number.isFinite(scrollTop) ? Math.max(0, scrollTop) : 0;
  const delta = (newRowH - oldRowH) * Math.max(0, anchorIndex);
  if (!Number.isFinite(delta)) return base;
  return Math.max(0, base + delta);
}

/**
 * Applies a pitch correction to the scroller while keeping the row under the
 * viewport top at the same place. Only meaningful when the list is windowed;
 * `rowH` is the current pitch the mounted window was computed with.
 */
export function rebaseToPitch(spacer: HTMLElement, oldRowH: number, newRowH: number): void {
  const scroller = scrollAncestor(spacer);
  if (!scroller) return;
  const { scrollTop } = scrollMetrics(spacer);
  const anchor = Math.floor(scrollTop / (oldRowH || 1));
  const nextLocal = rebaseScrollTop({ scrollTop, oldRowH, newRowH, anchorIndex: anchor });
  // `nextLocal` is relative to the list, whose own offset inside the scroller is
  // the difference between its box and the scroller's scroll origin.
  const listOffset = spacer.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
  scroller.scrollTop = nextLocal + listOffset;
}

function scrollAncestor(el: HTMLElement): HTMLElement | null {
  let node = el.parentElement;
  while (node) {
    if (/(auto|scroll|overlay)/.test(getComputedStyle(node).overflowY)) return node;
    node = node.parentElement;
  }
  return null;
}

/** Bring an unmounted row into the virtual window before focusing its real button. */
export function scrollToListRow(spacer: HTMLElement, index: number, rowH: number): void {
  if (!Number.isInteger(index) || index < 0 || !Number.isFinite(rowH) || rowH <= 0) return;
  const scroller = scrollAncestor(spacer);
  if (!scroller) return;
  const listOffset = spacer.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
  const center = listOffset + (index + 0.5) * rowH;
  scroller.scrollTop = Math.max(0, center - scroller.clientHeight / 2);
}

/**
 * Scroll position of `spacer` inside its scrolling ancestor, expressed as an
 * offset *within the spacer*. The list sits below other chrome (toolbar, sort
 * bar), and the spacer's own padding changes as the window moves, so the box
 * difference from the current frame is not stable. The list's static offset in
 * the scroller's content is: it only depends on what is above the list.
 */
export function scrollMetrics(spacer: HTMLElement): ScrollMetrics {
  const scroller = scrollAncestor(spacer);
  if (!scroller) {
    const rect = spacer.getBoundingClientRect();
    const offsetTop = rect.top + window.scrollY;
    const visibleTop = Math.max(rect.top, 0);
    return { scrollTop: Math.max(0, window.scrollY - offsetTop), viewportH: Math.max(0, window.innerHeight - visibleTop) };
  }
  const rect = spacer.getBoundingClientRect();
  const box = scroller.getBoundingClientRect();
  const offsetTop = rect.top - box.top + scroller.scrollTop;
  const visibleTop = Math.max(rect.top, box.top);
  return {
    scrollTop: Math.max(0, scroller.scrollTop - offsetTop),
    viewportH: Math.max(0, Math.min(box.bottom, window.innerHeight) - visibleTop),
  };
}

/**
 * True when the scrolling ancestor is already at its end. A pitch correction can
 * grow the list under a user who was at the bottom, so the list view re-pins
 * instead of leaving them stranded one screen short of the end.
 */
export function isScrolledToBottom(spacer: HTMLElement): boolean {
  const scroller = scrollAncestor(spacer);
  if (!scroller) return false;
  return scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 2;
}

export function scrollToBottom(spacer: HTMLElement): void {
  const scroller = scrollAncestor(spacer);
  if (scroller) scroller.scrollTop = scroller.scrollHeight;
}

/**
 * Calls `onChange` once immediately, then on scroll/resize, coalesced to one
 * call per frame: the handler reads layout boxes, so per-event recompute on a
 * trackpad flick would force a layout read per wheel tick. Returns the cleanup.
 */
export function watchScroll(spacer: HTMLElement, onChange: () => void): () => void {
  const scroller = scrollAncestor(spacer);
  let raf = 0;
  const schedule = () => {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      onChange();
    });
  };
  const target: EventTarget = scroller ?? window;
  target.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", schedule);
  // Observe the scroller AND the list. The window's own padding changes the list
  // box, and the browser clamps scrollTop when the total height shrinks; that
  // clamp fires no scroll event, so without observing the list the final frame
  // keeps describing the pre-clamp layout.
  const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
  if (ro) {
    if (scroller) ro.observe(scroller);
    ro.observe(spacer);
  }
  onChange();
  return () => {
    target.removeEventListener("scroll", schedule);
    window.removeEventListener("resize", schedule);
    ro?.disconnect();
    if (raf) cancelAnimationFrame(raf);
  };
}
