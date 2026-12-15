import { DOCK_GAP_PX, DOCK_ICON_MIN_PX, DOCK_MENUBAR_PX, DOCK_SEPARATOR_PX } from "./dock-appearance.ts";
import type { DockEntry } from "./dock-groups.ts";
import type { WindowState } from "./window-store.ts";

type DockSlot = DockEntry
  | { kind: "sep"; key: string }
  | { kind: "plain"; id: "launchpad" | "mission-control" | "trash"; label: string; image?: string }
  | { kind: "windows"; id: string; windows: readonly WindowState[] };

export function dockSlots(
  entries: readonly DockEntry[],
  minimized: readonly WindowState[],
  running: ReadonlySet<string>,
  width: number,
  height: number,
  vertical: boolean,
): DockSlot[] {
  const axis = vertical ? height - DOCK_MENUBAR_PX : width;
  // Shell inset, row padding and border occupy 38px. dockFit separately reserves hover space.
  const room = axis - 38 - DOCK_SEPARATOR_PX;
  const capacity = Math.floor(room / (DOCK_ICON_MIN_PX + DOCK_GAP_PX)) - 3;
  const stack = minimized.length > 1 && entries.length + minimized.length > capacity;
  const windowSlots: DockSlot[] = stack
    ? [{ kind: "windows", id: "minimized", windows: minimized }]
    : minimized.map(win => ({ kind: "windows", id: "min-" + win.id, windows: [win] }));
  const limit = Math.max(1, capacity - windowSlots.length);
  const apps = entries.slice(0, limit);
  if (entries.length > limit) {
    const items = entries.slice(limit - 1).flatMap(entry => entry.kind === "app" ? [entry.item] : entry.items);
    apps[limit - 1] = {
      kind: "group", id: "more-apps", label: "More apps", items,
      hasRunning: items.some(item => running.has(item.app)),
    };
  }
  return [
    ...apps,
    { kind: "plain", id: "launchpad", label: "Launchpad", image: "/app-icons/launchpad.webp" },
    { kind: "plain", id: "mission-control", label: "Mission Control", image: "/app-icons/mission-control.webp" },
    { kind: "sep", key: "sep-system" },
    ...windowSlots,
    { kind: "plain", id: "trash", label: "Trash" },
  ];
}

// Reposition after magnification, even when the popover itself did not resize.
export function keepDockPopoverVisible(node: HTMLElement) {
  const row = node.closest("nav");
  const reposition = () => {
    node.style.translate = "";
    const rect = node.getBoundingClientRect();
    const x = Math.max(8 - rect.left, Math.min(0, window.innerWidth - rect.right - 8));
    const y = Math.max(DOCK_MENUBAR_PX + 8 - rect.top, Math.min(0, window.innerHeight - rect.bottom - 8));
    node.style.translate = x + "px " + y + "px";
  };
  const observer = new ResizeObserver(reposition);
  observer.observe(node);
  if (row) observer.observe(row);
  window.addEventListener("resize", reposition);
  return {
    destroy() {
      observer.disconnect();
      window.removeEventListener("resize", reposition);
    },
  };
}
