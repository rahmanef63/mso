// Pure index arithmetic for dragging a Reel timeline clip to a new position.
// The caller supplies pixel geometry read from the DOM; this module decides which
// gap the pointer is over and which array index that gap means once the dragged
// clip has been removed from the list. It never touches the DOM and never orders
// the clips itself: the result feeds the existing `moveItem` delta path.
export type ClipDropSlot = { index: number; leftPx: number; widthPx: number };

export type ClipDropInput = {
  pointerXPx: number;
  sourceIndex: number;
  /** Rendered slots in list order; `index` is the clip's array index. */
  slots: readonly ClipDropSlot[];
  /** Optional horizontal bounds of the lane so a pointer past the edge clamps. */
  laneLeftPx?: number;
  laneRightPx?: number;
};

export type ClipDrop = {
  /** Insertion gap, 0 = before the first clip, slots.length = after the last. */
  gap: number;
  /** Destination index for the dragged clip after removal. */
  targetIndex: number;
  /** Left edge of the gap in lane pixels, for drawing the drop indicator. */
  gapLeftPx: number;
};

export function dropIndexFromPointer(input: ClipDropInput): ClipDrop | null {
  const { slots, sourceIndex } = input;
  if (slots.length === 0) return null;
  if (!Number.isInteger(sourceIndex) || sourceIndex < 0 || sourceIndex >= slots.length) return null;
  if (!Number.isFinite(input.pointerXPx)) return null;

  const ordered = slots.filter((slot) => Number.isInteger(slot.index)).sort((a, b) => a.index - b.index);
  if (ordered.length === 0) return null;

  let x = input.pointerXPx;
  const { laneLeftPx, laneRightPx } = input;
  if (Number.isFinite(laneLeftPx)) x = Math.max(laneLeftPx as number, x);
  if (Number.isFinite(laneRightPx)) x = Math.min(laneRightPx as number, x);

  let gap = 0;
  for (const slot of ordered) {
    const width = Number.isFinite(slot.widthPx) ? Math.max(0, slot.widthPx) : 0;
    const left = Number.isFinite(slot.leftPx) ? slot.leftPx : 0;
    const center = left + width / 2;
    if (x >= center) gap += 1;
  }

  const last = ordered[ordered.length - 1]!;
  const lastRight = (Number.isFinite(last.leftPx) ? last.leftPx : 0) + Math.max(0, last.widthPx);
  const gapLeftPx = gap < ordered.length ? (Number.isFinite(ordered[gap]!.leftPx) ? ordered[gap]!.leftPx : 0) : lastRight;

  // Removing the dragged clip shifts every later gap back by one.
  const shifted = gap > sourceIndex ? gap - 1 : gap;
  const targetIndex = Math.min(ordered.length - 1, Math.max(0, shifted));
  return { gap, targetIndex, gapLeftPx };
}
