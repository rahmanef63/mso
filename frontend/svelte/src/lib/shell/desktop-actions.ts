import type { WindowState } from "./window-store.ts";

export type ShellPanel = "notifications" | "themes" | "switcher";
export type CornerAction = "overview" | "search" | "desktop";

export function cornerAction(x: number, y: number, width: number, height: number): CornerAction | null {
  if (x < 0 || y < 0 || x >= width || y >= height) return null;
  if (x >= width - 6 && y < 6) return "overview";
  if (y < height - 6) return null;
  if (x < 6) return "search";
  return x >= width - 6 ? "desktop" : null;
}

// A minimized window can retain the highest z value even after losing focus.
export function recentApps(windows: readonly WindowState[], focused: string | null) {
  const apps = new Map<string, WindowState>();
  const recent = [...windows].sort((a, b) =>
    Number(b.id === focused) - Number(a.id === focused) || b.z - a.z);
  for (const win of recent) {
    if (!apps.has(win.app)) apps.set(win.app, win);
  }
  return Array.from(apps.values());
}

export function nextIndex(index: number, backwards: boolean, count: number) {
  return count ? (index + (backwards ? -1 : 1) + count) % count : 0;
}
