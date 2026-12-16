// Desktop widget set: which widgets are enabled, their order, and their size.
//
// Ported from the v1 `widget-registry.ts` with the same 16 types and the same persisted
// key (`mso:desktop-widgets`), so a browser that already arranged its desktop under the
// React shell keeps that arrangement instead of being reset by the cutover.
//
// This is deliberately a pure module: storage is injected, so the picker, the desktop
// layer and the tests all drive the same logic, and the `rawLocalStorageSlices` ratchet
// stays on the one module that already owns browser storage.

import { getShellStorage, type StorageLike } from "../shell/shell-prefs-store.ts";

export type WidgetId =
  | "cpu" | "mem" | "disk" | "net" | "uptime"
  | "clock" | "calendar" | "timer" | "tasks" | "notes" | "markdown" | "html"
  | "embed" | "quicklinks" | "theme" | "shell";

export type WidgetSize = "s" | "m" | "l";

export type WidgetMeta = {
  readonly id: WidgetId;
  readonly title: string;
  /** Data-backed widgets read /api/v1/sys/stats; the rest are local or configurable. */
  readonly data: boolean;
  /** A description marks widgets available to add in this shell version. */
  readonly description?: string;
};

/** Order here is the order a fresh desktop shows them in the picker. */
export const WIDGET_META: readonly WidgetMeta[] = [
  { id: "cpu", title: "CPU", data: true, description: "Processor load" },
  { id: "mem", title: "Memory", data: true, description: "Memory in use" },
  { id: "disk", title: "Storage", data: true, description: "Disk space in use" },
  { id: "net", title: "Network", data: true, description: "Data received and sent" },
  { id: "uptime", title: "Uptime", data: true, description: "Time since the host booted" },
  { id: "clock", title: "Clock", data: false, description: "Local time" },
  { id: "calendar", title: "Calendar", data: false, description: "Today’s date" },
  { id: "timer", title: "Timer", data: false },
  { id: "tasks", title: "Tasks", data: false },
  { id: "notes", title: "Notes", data: false },
  { id: "markdown", title: "Markdown", data: false },
  { id: "html", title: "HTML", data: false },
  { id: "embed", title: "Embed", data: false },
  { id: "quicklinks", title: "Quicklinks", data: false },
  { id: "theme", title: "Theme", data: false },
  { id: "shell", title: "Shell", data: false },
];

const KNOWN = new Set<string>(WIDGET_META.map((w) => w.id));

/** Same key the React shell wrote. Renaming it would silently drop every existing layout. */
export const WIDGET_STORAGE_KEY = "mso:desktop-widgets";
/** Pre-registry on/off flag ("1"/"0"). v1 read it when the registry key was absent. */
export const LEGACY_WIDGET_FLAG_KEY = "sv:desktop-widgets";
export const DEFAULT_ENABLED: readonly WidgetId[] = ["cpu", "mem", "disk"];
export const DEFAULT_SIZES: Readonly<Partial<Record<WidgetId, WidgetSize>>> = { cpu: "m", mem: "m", disk: "m" };

export type WidgetState = {
  on: boolean;
  enabled: WidgetId[];
  sizes: Partial<Record<WidgetId, WidgetSize>>;
};

export const DEFAULT_WIDGET_STATE: WidgetState = Object.freeze({
  on: true,
  enabled: [...DEFAULT_ENABLED],
  sizes: { ...DEFAULT_SIZES },
}) as WidgetState;

export function isWidgetId(value: unknown): value is WidgetId {
  return typeof value === "string" && KNOWN.has(value);
}

export function isWidgetSize(value: unknown): value is WidgetSize {
  return value === "s" || value === "m" || value === "l";
}

/** Width in px per size. v1 used 176/240/288 and the desktop clamp assumed them. */
export const SIZE_PX: Readonly<Record<WidgetSize, number>> = { s: 176, m: 240, l: 288 };

/**
 * Validates a persisted or hand-edited blob. Unknown ids are dropped rather than kept,
 * because a widget id with no renderer would occupy a slot the user cannot remove.
 * Exported so the store and the tests agree on one answer.
 */
export function normalizeWidgetState(raw: unknown): WidgetState {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ...DEFAULT_WIDGET_STATE };
  const rec = raw as Record<string, unknown>;

  // A legacy `on` flag was stored as the string "1"/"0" before the registry existed.
  const on = rec.on === "1" ? true : rec.on === "0" ? false : rec.on === false ? false : true;

  const enabledRaw = Array.isArray(rec.enabled) ? rec.enabled.filter(isWidgetId) : [];
  const enabled = [...new Set(enabledRaw)];

  const sizes: Partial<Record<WidgetId, WidgetSize>> = {};
  if (rec.sizes && typeof rec.sizes === "object" && !Array.isArray(rec.sizes)) {
    for (const [key, value] of Object.entries(rec.sizes as Record<string, unknown>)) {
      if (isWidgetId(key) && isWidgetSize(value)) sizes[key] = value;
    }
  }

  return {
    on,
    // An empty enabled list is a legitimate choice (hide everything); only a missing or
    // fully-invalid list falls back to the default desktop.
    enabled: enabledRaw.length > 0 || Array.isArray(rec.enabled) ? enabled : [...DEFAULT_ENABLED],
    sizes,
  };
}

export function readWidgetState(storage: StorageLike | null = getShellStorage()): WidgetState {
  if (!storage) return { ...DEFAULT_WIDGET_STATE };
  try {
    const raw = storage.getItem(WIDGET_STORAGE_KEY);
    // No registry key yet: honour the pre-registry flag, so a browser that had the
    // widgets turned off does not get them back at the cutover.
    if (!raw) return { ...DEFAULT_WIDGET_STATE, on: storage.getItem(LEGACY_WIDGET_FLAG_KEY) !== "0" };
    return normalizeWidgetState(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_WIDGET_STATE };
  }
}

/** v1 free-positioned its widgets and kept the arrangement next to the registry
 *  fields. v2 neither renders nor edits it, but it must not erase it either: a v1
 *  browser that toggles a widget in v2 would otherwise lose the arrangement for
 *  good. Only entries a v1 build could have written survive: a known widget id
 *  with finite, non-negative x and y. Nothing else is carried, so unknown-field
 *  handling stays exactly as it was. */
type PreservedPosition = { x: number; y: number };

function preservedPositions(raw: unknown): Record<string, PreservedPosition> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const source = (raw as Record<string, unknown>).positions;
  if (!source || typeof source !== "object" || Array.isArray(source)) return {};
  const out: Record<string, PreservedPosition> = {};
  for (const [id, value] of Object.entries(source as Record<string, unknown>)) {
    if (!isWidgetId(id) || !value || typeof value !== "object" || Array.isArray(value)) continue;
    const { x, y } = value as { x?: unknown; y?: unknown };
    if (typeof x !== "number" || typeof y !== "number") continue;
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0) continue;
    out[id] = { x, y };
  }
  return out;
}

export function writeWidgetState(state: WidgetState, storage: StorageLike | null = getShellStorage()): boolean {
  if (!storage) return false;
  try {
    let existing: unknown = null;
    try {
      const raw = storage.getItem(WIDGET_STORAGE_KEY);
      existing = raw ? JSON.parse(raw) : null;
    } catch {
      // Corrupt blob: the write replaces it exactly as it did before.
      existing = null;
    }
    const positions = preservedPositions(existing);
    const next = Object.keys(positions).length > 0 ? { ...state, positions } : state;
    storage.setItem(WIDGET_STORAGE_KEY, JSON.stringify(next));
    return true;
  } catch {
    // Full quota or blocked storage: the desktop falls back to defaults next load
    // rather than throwing in the middle of a drag.
    return false;
  }
}

/** Adds a widget to the end of the desktop, or removes it. Turning off the last one is
 *  allowed: an intentionally empty desktop is a preference, not an error. */
export function toggleWidget(state: WidgetState, id: WidgetId): WidgetState {
  const has = state.enabled.includes(id);
  return {
    ...state,
    enabled: has ? state.enabled.filter((w) => w !== id) : [...state.enabled, id],
  };
}

/** Picker additions reveal the desktop, while removing an entry preserves visibility. */
export function toggleWidgetFromPicker(state: WidgetState, id: WidgetId): WidgetState {
  if (state.enabled.includes(id)) return toggleWidget(state, id);
  if (!WIDGET_META.some((widget) => widget.id === id && widget.description)) return state;
  return setWidgetsOn(toggleWidget(state, id), true);
}

/** Reorders the desktop. The `enabled` array is the persisted order, so a move is one
 *  splice: clamp the requested slot, remove the widget, insert it at the target.
 *  Unknown ids and moves that would not change the order return the same state object,
 *  which lets the desktop skip a redundant write. */
export function moveWidget(state: WidgetState, id: WidgetId, toIndex: number): WidgetState {
  const from = state.enabled.indexOf(id);
  if (from === -1) return state;
  const last = state.enabled.length - 1;
  const target = Number.isNaN(toIndex) ? from : Math.min(last, Math.max(0, Math.trunc(toIndex)));
  if (target === from) return state;
  const enabled = [...state.enabled];
  enabled.splice(from, 1);
  enabled.splice(target, 0, id);
  return { ...state, enabled };
}

export function setWidgetSize(state: WidgetState, id: WidgetId, size: WidgetSize): WidgetState {
  return { ...state, sizes: { ...state.sizes, [id]: size } };
}

export function setWidgetsOn(state: WidgetState, on: boolean): WidgetState {
  return { ...state, on };
}

export function sizeOf(state: WidgetState, id: WidgetId): WidgetSize {
  const size = state.sizes[id];
  return isWidgetSize(size) ? size : "m";
}
