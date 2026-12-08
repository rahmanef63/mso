// Windowed rendering primitives for the Files icon grid.
// Extends the list windowing math in `files-window.ts` to multi-column CSS Grid
// layouts: rows are windowed in whole-row slices (`start = startRow * columns`)
// so mounted cells always start in column 0 and top/bottom padding preserves
// honest scrollbar geometry.

import { LIST_WINDOW_THRESHOLD, visibleRange } from "./files-window.ts";

/** Below this many entries the plain "render everything" path is cheaper. */
export const GRID_WINDOW_THRESHOLD = LIST_WINDOW_THRESHOLD;
/** Extra grid rows mounted above and below the viewport to prevent blank bands. */
export const DEFAULT_GRID_OVERSCAN_ROWS = 3;

export type VisibleGridRange = {
  /** First mounted entry index, inclusive (aligned to column 0). */
  start: number;
  /** Last mounted entry index, exclusive, so callers can `slice(start, end)`. */
  end: number;
  /** First mounted row index, inclusive. */
  startRow: number;
  /** Last mounted row index, exclusive. */
  endRow: number;
  /** Total row count (`Math.ceil(count / columns)`). */
  totalRows: number;
  /** Top spacer padding in px. */
  padTop: number;
  /** Bottom spacer padding in px. */
  padBottom: number;
  /** Full scroll height of all grid rows in px. */
  totalHeight: number;
};

/** Pure arithmetic for a multi-column virtualized grid. No DOM, no runes. */
export function visibleGridRange({
  scrollTop,
  viewportH,
  rowH,
  columns,
  count,
  overscan = DEFAULT_GRID_OVERSCAN_ROWS,
}: {
  scrollTop: number;
  viewportH: number;
  rowH: number;
  columns: number;
  count: number;
  overscan?: number;
}): VisibleGridRange {
  const cols = Number.isFinite(columns) ? Math.max(1, Math.trunc(columns)) : 1;
  if (!(count > 0) || !(rowH > 0)) {
    return { start: 0, end: 0, startRow: 0, endRow: 0, totalRows: 0, padTop: 0, padBottom: 0, totalHeight: 0 };
  }
  const totalRows = Math.ceil(count / cols);
  const rows = visibleRange({ scrollTop, viewportH, rowH, count: totalRows, overscan });
  const start = Math.min(count, rows.start * cols);
  const end = Math.min(count, rows.end * cols);
  const padTop = rows.start * rowH;
  const padBottom = Math.max(0, rows.totalHeight - rows.end * rowH);
  return {
    start,
    end,
    startRow: rows.start,
    endRow: rows.end,
    totalRows,
    padTop,
    padBottom,
    totalHeight: rows.totalHeight,
  };
}

/** Counts the resolved CSS Grid tracks on `gridEl`, falling back to DOM cell tops. */
export function measureGridColumns(gridEl: HTMLElement, fallbackCols = 1): number {
  const style = typeof getComputedStyle === "function" ? getComputedStyle(gridEl) : null;
  const tpl = style?.gridTemplateColumns?.trim() ?? "";
  if (tpl && tpl !== "none") {
    const tracks = tpl.split(/\s+/).filter(Boolean).length;
    if (tracks >= 1) return tracks;
  }
  const cells = gridEl.querySelectorAll<HTMLElement>(".icon-cell");
  if (cells.length >= 2) {
    const firstTop = cells[0].getBoundingClientRect().top;
    let count = 0;
    for (const cell of cells) {
      if (Math.abs(cell.getBoundingClientRect().top - firstTop) <= 2) count += 1;
      else break;
    }
    if (count >= 1) return count;
  }
  return Math.max(1, fallbackCols);
}

/** Measures the vertical pitch (cell height + row gap) across mounted grid rows. */
export function measureGridRowPitch(gridEl: HTMLElement, columns: number, fallbackRowH: number): number {
  const cells = gridEl.querySelectorAll<HTMLElement>(".icon-cell");
  if (cells.length === 0) return fallbackRowH;
  const cols = Math.max(1, Math.trunc(columns));
  const lastIndex = cells.length - 1;
  const rowDelta = Math.floor(lastIndex / cols);
  if (rowDelta >= 1) {
    const firstTop = cells[0].getBoundingClientRect().top;
    const lastTop = cells[lastIndex].getBoundingClientRect().top;
    const measured = (lastTop - firstTop) / rowDelta;
    if (Number.isFinite(measured) && measured > 0) return measured;
  }
  const rowGap = typeof getComputedStyle === "function" ? parseFloat(getComputedStyle(gridEl).rowGap || "0") || 0 : 0;
  const single = cells[0].getBoundingClientRect().height + rowGap;
  return Number.isFinite(single) && single > 0 ? single : fallbackRowH;
}
