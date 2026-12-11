import type { ShellLayoutState, SnapZone, WindowState } from "./window-store.ts";

const OPPOSITE: Partial<Record<SnapZone, SnapZone>> = {
  left: "right",
  right: "left",
  top: "bottom",
  bottom: "top",
};

/** The empty half Windows Snap Assist offers after a half snap. Corners stay unset. */
export function remainderZone(zone: SnapZone): SnapZone | null {
  return OPPOSITE[zone] ?? null;
}

/** Other open windows that can fill the empty half. The snapped window is excluded. */
export function assistCandidates(layout: ShellLayoutState, snappedId: string): WindowState[] {
  const picked: WindowState[] = [];
  for (const id of layout.order) {
    if (id === snappedId) continue;
    const win = layout.windows[id];
    if (!win || win.minimized) continue;
    picked.push(win);
  }
  return picked;
}
