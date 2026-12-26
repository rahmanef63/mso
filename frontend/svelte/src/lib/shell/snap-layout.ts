import type { SnapZone } from "./window-store.ts";

export const SNAP_LAYOUT_OPTIONS: readonly { zone: SnapZone; label: string }[] = [
  { zone: "left", label: "Left Half" },
  { zone: "right", label: "Right Half" },
  { zone: "full", label: "Full" },
  { zone: "tl", label: "Top-Left" },
  { zone: "tr", label: "Top-Right" },
  { zone: "bl", label: "Bottom-Left" },
  { zone: "br", label: "Bottom-Right" },
];

type Edges = Pick<DOMRect, "top" | "left" | "right" | "bottom">;
const gap = 6;

export function placeSnapMenu(area: Edges, anchor: Edges, width: number, height: number, alignLeft: boolean) {
  const left = Math.max(area.left + gap, Math.min(alignLeft ? anchor.left : anchor.right - width, area.right - width - gap));
  const below = area.bottom - anchor.bottom - gap;
  const above = anchor.top - area.top - gap;
  const flip = height > below && above > below;
  const maxHeight = Math.max(0, flip ? above : below);
  // Keep the pointer inside the control or its menu even during a slow crossing.
  const top = flip ? anchor.top - Math.min(height, maxHeight) : anchor.bottom;
  return { left, top, maxHeight };
}

// A native popover escapes the rounded window's clip. Older engines scroll inside the frame.
export function anchorSnapMenu(menu: HTMLElement, anchor: HTMLElement, alignLeft: boolean) {
  const floating = typeof menu.showPopover === "function";
  const area = anchor.closest(floating ? ".window-area" : ".win-frame");
  if (!area) return;
  if (floating) menu.showPopover();
  const place = () => {
    const bounds = area.getBoundingClientRect();
    const rect = anchor.getBoundingClientRect();
    const offset = floating ? null : menu.offsetParent?.getBoundingClientRect();
    menu.style.maxWidth = Math.max(0, bounds.width - 2 * gap) + "px";
    const height = menu.scrollHeight + menu.offsetHeight - menu.clientHeight;
    const { left, top, maxHeight } = placeSnapMenu(bounds, rect, menu.getBoundingClientRect().width, height, alignLeft);
    menu.style.left = left - (offset?.left ?? 0) + "px";
    menu.style.top = top - (offset?.top ?? 0) + "px";
    menu.style.maxHeight = maxHeight + "px";
  };
  place();
  const observer = new ResizeObserver(place);
  observer.observe(area);
  observer.observe(anchor);
  observer.observe(menu);
  return () => observer.disconnect();
}
