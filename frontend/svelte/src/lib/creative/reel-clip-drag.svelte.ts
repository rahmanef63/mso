// Pointer-drag reorder for Reel timeline clips.
// Keeps the DOM plumbing out of the component: the caller passes the pointerdown
// event plus the clip's array index, and this reports which index to move to.
// The `<` / `>` buttons stay the keyboard/AT path and never go through here.
import { dropIndexFromPointer, type ClipDrop, type ClipDropSlot } from "./reel-reorder.ts";

const DRAG_THRESHOLD_PX = 4;

export type ClipDrag = {
  /** True once the pointer moved past the threshold, so clicks still select. */
  readonly active: boolean;
  readonly fromIndex: number | null;
  /** Lane-relative x of the drop gap, or null when the drop is a no-op. */
  readonly indicatorLeftPx: number | null;
  start(event: PointerEvent, index: number): void;
  move(event: PointerEvent): void;
  end(event: PointerEvent): void;
  cancel(): void;
};

export function createClipDrag(onDrop: (fromIndex: number, toIndex: number) => void): ClipDrag {
  let active = $state(false);
  let fromIndex = $state<number | null>(null);
  let indicatorLeftPx = $state<number | null>(null);

  let startX = 0;
  let pointerId = -1;
  let captureEl: HTMLElement | null = null;
  let slots: ClipDropSlot[] = [];
  let laneLeft = 0;
  let laneWidth = 0;
  let drop: ClipDrop | null = null;

  function reset() {
    active = false;
    fromIndex = null;
    indicatorLeftPx = null;
    slots = [];
    laneLeft = 0;
    laneWidth = 0;
    drop = null;
    pointerId = -1;
    captureEl = null;
  }

  function start(event: PointerEvent, index: number) {
    if (event.button !== 0) return;
    const el = event.currentTarget as HTMLElement | null;
    const target = event.target as Element | null;
    // Trim handles own their own pointer path; selects need their native pointer.
    if (!el || target?.closest(".trim-handle, select")) return;
    const lane = el.closest(".video-lane");
    if (!lane) return;
    const rect = lane.getBoundingClientRect();
    if (!(rect.width > 0)) return;

    const nextSlots: ClipDropSlot[] = [];
    lane.querySelectorAll(".clip-slot").forEach((slotEl, i) => {
      const r = slotEl.getBoundingClientRect();
      nextSlots.push({ index: i, leftPx: r.left - rect.left, widthPx: r.width });
    });
    slots = nextSlots;
    laneLeft = rect.left;
    laneWidth = rect.width;
    startX = event.clientX;
    pointerId = event.pointerId;
    captureEl = el;
    fromIndex = index;
    active = false;
    drop = null;
    indicatorLeftPx = null;
  }

  function move(event: PointerEvent) {
    if (fromIndex === null || event.pointerId !== pointerId) return;
    if (!active) {
      // Below the threshold this is still a click, so keep click/selection intact.
      if (Math.abs(event.clientX - startX) < DRAG_THRESHOLD_PX) return;
      active = true;
      captureEl?.setPointerCapture?.(pointerId);
    }
    event.preventDefault();
    // Slots were measured relative to the lane, so convert the pointer the same way.
    drop = dropIndexFromPointer({
      pointerXPx: event.clientX - laneLeft,
      sourceIndex: fromIndex,
      slots,
      laneLeftPx: 0,
      laneRightPx: laneWidth,
    });
    indicatorLeftPx = drop && drop.gap !== fromIndex && drop.gap !== fromIndex + 1 ? drop.gapLeftPx : null;
  }

  function end(event: PointerEvent) {
    if (fromIndex === null) return;
    const from = fromIndex;
    const to = drop?.targetIndex ?? from;
    const moved = active;
    if (captureEl?.hasPointerCapture?.(event.pointerId)) captureEl.releasePointerCapture(event.pointerId);
    reset();
    if (moved && to !== from) onDrop(from, to);
  }

  return {
    get active() {
      return active;
    },
    get fromIndex() {
      return fromIndex;
    },
    get indicatorLeftPx() {
      return indicatorLeftPx;
    },
    start,
    move,
    end,
    cancel: reset,
  };
}
