import { DOCK_APPS, visibleDockApps, type DockAppDef } from "./shell-registry.ts";
import { getShellStorage, type StorageLike } from "./shell-prefs-store.ts";

export type ShellRole = "viewer" | "operator" | "owner" | null | undefined;

export type DesktopIconDef = Readonly<Omit<DockAppDef, "label"> & { badge: string }>;

// Only desktop membership, initial order and compact badge belong here.
// Titles, permissions, payloads and multi-window behavior follow the launcher.
const desktopBadges: Readonly<Record<string, string>> = {
  assistant: "AI", files: "FS", editor: "ED", docs: "DC", workflows: "WF",
  organization: "OR", extensions: "EX", processes: "PR", services: "SV",
  packages: "PK", apps: "AP", settings: "ST", clipboard: "CB", inspector: "IN",
  memory: "MG", store: "AS", infra: "IF", integrations: "IG", channels: "CH",
  terminal: "TM", devices: "DV",
};

function desktopIcons(apps: readonly DockAppDef[]): DesktopIconDef[] {
  const registry = new Map(apps.map(app => [app.app, app]));
  return Object.entries(desktopBadges).flatMap(([id, badge]) => {
    const definition = registry.get(id);
    return definition ? [{ ...definition, badge }] : [];
  });
}

export const DESKTOP_ICONS: readonly DesktopIconDef[] = desktopIcons(DOCK_APPS);

export function visibleDesktopIcons(role: ShellRole): DesktopIconDef[] {
  return desktopIcons(visibleDockApps(role));
}

/** Where the user's drag-reorder preference lives. The shell preference store owns
 *  validation and blocked-storage handling; this key only stores icon ids. */
export const DESKTOP_ICON_ORDER_KEY = "mso:desktop-icon-order";

function normalizeIconOrder(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const order: string[] = [];
  for (const value of raw) {
    if (typeof value !== "string") continue;
    const app = value.trim();
    if (!app || seen.has(app)) continue;
    seen.add(app);
    order.push(app);
  }
  return order;
}

/** Reads the saved icon order. A missing, corrupt or blocked store means the default
 *  desktop order, never a thrown error during shell mount. */
export function readDesktopIconOrder(storage?: StorageLike | null): string[] {
  const target = storage === undefined ? getShellStorage() : storage;
  if (!target) return [];
  try {
    const raw = target.getItem(DESKTOP_ICON_ORDER_KEY);
    if (!raw) return [];
    return normalizeIconOrder(JSON.parse(raw));
  } catch {
    return [];
  }
}

/** Persists the icon order and reports whether the browser accepted the write. A full
 *  quota or blocked store only loses the arrangement, not the reorder in this session. */
export function writeDesktopIconOrder(order: readonly string[], storage?: StorageLike | null): boolean {
  const target = storage === undefined ? getShellStorage() : storage;
  if (!target) return false;
  try {
    target.setItem(DESKTOP_ICON_ORDER_KEY, JSON.stringify(normalizeIconOrder(order)));
    return true;
  } catch {
    return false;
  }
}

/** Applies a saved order: known saved icons first in that order, then every icon that
 *  was not saved (including icons added since the arrangement was written). Unknown
 *  ids and duplicates are dropped. Role filtering happens before this call, so hidden
 *  owner-only ids stay in the saved order without taking a visible slot. */
export function orderDesktopIcons<T extends { readonly app: string }>(
  icons: readonly T[],
  order: readonly string[],
): T[] {
  const byApp = new Map(icons.map((icon) => [icon.app, icon]));
  const seen = new Set<string>();
  const arranged: T[] = [];
  for (const app of order) {
    const icon = byApp.get(app);
    if (!icon || seen.has(app)) continue;
    seen.add(app);
    arranged.push(icon);
  }
  for (const icon of icons) {
    if (seen.has(icon.app)) continue;
    seen.add(icon.app);
    arranged.push(icon);
  }
  return arranged;
}

/** Moves `app` into the slot `targetApp` occupied before the move. That is what a drop
 *  on a tile means: dragging down lands after the target and dragging up lands before
 *  it, matching `moveWidget` and making the last slot reachable. Unknown ids and equal
 *  ids return the original array so callers can skip a storage write. */
export function moveDesktopIcon(
  order: readonly string[],
  app: string,
  targetApp: string,
): readonly string[] {
  if (app === targetApp) return order;
  if (!order.includes(app) || !order.includes(targetApp)) return order;
  const targetIndex = order.indexOf(targetApp);
  const next = order.filter((id) => id !== app);
  next.splice(targetIndex, 0, app);
  return next.every((id, index) => id === order[index]) ? order : next;
}
