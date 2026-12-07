import { getShellStorage, type StorageLike } from "./shell-prefs-store.ts";

export type ShellRole = "viewer" | "operator" | "owner" | null | undefined;

export type DesktopIconDef = {
  readonly app: string;
  readonly title: string;
  readonly badge: string;
  readonly ownerOnly?: boolean;
  readonly multi?: boolean;
  readonly payload?: unknown;
};

export const MIN_FONT_SCALE = 0.9;
export const MAX_FONT_SCALE = 1.2;
export const DEFAULT_FONT_SCALE = 1;

export const DESKTOP_ICONS: readonly DesktopIconDef[] = [
  { app: "assistant", title: "Alfa Assistant", badge: "AI" },
  { app: "files", title: "Files", badge: "FS", multi: true, payload: "~" },
  { app: "editor", title: "Code Editor", badge: "ED", multi: true },
  { app: "docs", title: "Docs & Changelog", badge: "DC" },
  { app: "workflows", title: "Workflows", badge: "WF" },
  { app: "organization", title: "Organization", badge: "OR" },
  { app: "extensions", title: "Extensions", badge: "EX" },
  { app: "processes", title: "Processes", badge: "PR" },
  { app: "services", title: "Services", badge: "SV" },
  { app: "packages", title: "Packages", badge: "PK" },
  { app: "apps", title: "Managed Apps", badge: "AP" },
  { app: "settings", title: "Settings", badge: "ST" },
  { app: "clipboard", title: "Clipboard", badge: "CB" },
  { app: "inspector", title: "Inspector", badge: "IN" },
  { app: "memory", title: "Memory Graph", badge: "MG", ownerOnly: true },
  { app: "store", title: "App Store", badge: "AS", ownerOnly: true },
  { app: "infra", title: "Infrastructure", badge: "IF", ownerOnly: true },
  { app: "integrations", title: "Integrations", badge: "IG", ownerOnly: true },
  { app: "channels", title: "Channels", badge: "CH", ownerOnly: true },
  { app: "terminal", title: "Terminal", badge: "TM", ownerOnly: true },
  { app: "devices", title: "Devices", badge: "DV", ownerOnly: true },
];

export function visibleDesktopIcons(role: ShellRole): DesktopIconDef[] {
  const isOwner = role === "owner";
  return DESKTOP_ICONS.filter((item) => !item.ownerOnly || isOwner);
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

/** Moves `app` directly before `targetApp`. Unknown ids, equal ids and a move that
 *  changes nothing return the original array so callers can skip a storage write. */
export function moveDesktopIcon(
  order: readonly string[],
  app: string,
  targetApp: string,
): readonly string[] {
  if (app === targetApp) return order;
  if (!order.includes(app) || !order.includes(targetApp)) return order;
  const next = order.filter((id) => id !== app);
  const targetIndex = next.indexOf(targetApp);
  next.splice(targetIndex, 0, app);
  return next.every((id, index) => id === order[index]) ? order : next;
}

export function clampFontScale(value: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_FONT_SCALE;
  }
  const bounded = Math.min(MAX_FONT_SCALE, Math.max(MIN_FONT_SCALE, value));
  return Math.round(bounded * 100) / 100;
}
