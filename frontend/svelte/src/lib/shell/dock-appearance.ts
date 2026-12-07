// Prototype for the two v1 dock preferences that have no v2 equivalent yet:
// the resting icon size (`small | medium | large`, stored as 40/50/64 px) and the
// magnification on/off flag, both kept in v1's `sv:dock`.
//
// This module only maps records; nothing reads or writes storage here and nothing
// is wired into the dock, so v2 behaviour is unchanged and the browser backup
// payload does not move. Two design rules make it safe to wire later:
//
// - "auto" is a fourth size choice and the default. It keeps today's behaviour
//   (the dock derives its base icon from the viewport), so a v2 user who never set
//   a size does not suddenly get v1's 50 px.
// - a named size is a CAPABILITY, not a fixed width: it is clamped to the same
//   [MIN, MAX] px band the dock already fits itself into, so a large dock cannot
//   overflow a phone-width stage.
import { isDockSizeChoice, type DockSizeChoice, type StorageLike } from "./shell-prefs-store.ts";

export { isDockSizeChoice };
export type { DockSizeChoice };

/** v1's resting px per named size, quoted from
 *  frontend/slices/appshell/lib/dock-prefs.ts at 0c324015^. */
export const DOCK_SIZE_PX: Readonly<Record<Exclude<DockSizeChoice, "auto">, number>> = {
  small: 40,
  medium: 50,
  large: 64,
};

/** The band the dock already clamps its viewport-derived base into. These were
 *  MacosDock.svelte's own constants; they move here so the fit and the size
 *  mapping cannot drift apart. */
export const DOCK_ICON_MIN_PX = 38;
export const DOCK_ICON_MAX_PX = 52;
export const DOCK_GAP_PX = 8;
export const DOCK_SEPARATOR_PX = 9;
export const DOCK_MENUBAR_PX = 26;
export const DOCK_MAG_RANGE = 138;
export const DOCK_MAG_MAX_SCALE = 1.42;

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

/** v2's stored choice when present and valid, else a valid v1 size, else "auto".
 *  An explicit v2 value always wins, even when it equals the default. */
export function resolveDockSize(stored: unknown, legacy: unknown): DockSizeChoice {
  const current = record(stored);
  if (current && Object.hasOwn(current, "dockSize") && isDockSizeChoice(current.dockSize)) return current.dockSize;
  const old = record(legacy);
  if (old && isDockSizeChoice(old.size) && old.size !== "auto") return old.size;
  return "auto";
}

/** Same precedence for the magnification flag: explicit v2 boolean, then a v1
 *  boolean, then today's behaviour (magnification on). */
export function resolveDockMagnify(stored: unknown, legacy: unknown): boolean {
  const current = record(stored);
  if (current && typeof current.dockMagnify === "boolean") return current.dockMagnify;
  const old = record(legacy);
  if (old && typeof old.magnify === "boolean") return old.magnify;
  return true;
}

/** The dock's own width fit, lifted out of MacosDock.svelte unchanged: it decides
 *  the resting icon size that still lets every slot fit, and reports "cramped". */
export type DockFitInput = {
  viewportWidth: number;
  viewportHeight: number;
  isVertical: boolean;
  count: number;
  seps: number;
  chipReserve: number;
};

export function dockFit(input: DockFitInput): { base: number; cramped: boolean } {
  const reserve = Math.round(DOCK_ICON_MAX_PX * 2.05);
  const axisSpan = input.isVertical
    ? Math.max(240, input.viewportHeight - DOCK_MENUBAR_PX - 36)
    : input.viewportWidth - 36;
  const room = axisSpan
    - input.chipReserve
    - DOCK_GAP_PX * Math.max(0, input.count - 1)
    - DOCK_SEPARATOR_PX * input.seps
    - reserve;
  const rawFit = Math.floor(room / Math.max(1, input.count - input.seps));
  const cramped = rawFit < DOCK_ICON_MIN_PX || input.viewportWidth < 768;
  return { base: Math.max(DOCK_ICON_MIN_PX, Math.min(DOCK_ICON_MAX_PX, rawFit)), cramped };
}

/** px for the dock's resting icon. "auto" is the fitted base; a named size can only
 *  lower it. Growing past the fitted base would render icons larger than the width
 *  the dock computed for them (dockLength uses fit.base), which is what clips on
 *  narrow stages, so the fitted base is the ceiling. */
export function dockIconPx(choice: DockSizeChoice, viewportBase: number): number {
  const base = Math.max(
    DOCK_ICON_MIN_PX,
    Math.min(DOCK_ICON_MAX_PX, Math.round(Number.isFinite(viewportBase) ? viewportBase : DOCK_ICON_MIN_PX)),
  );
  if (choice === "auto") return base;
  return Math.max(DOCK_ICON_MIN_PX, Math.min(base, Math.round(DOCK_SIZE_PX[choice])));
}

/** The cursor the magnification pass may use: null when the user turned
 *  magnification off, when reduced motion is requested, or when the dock is
 *  cramped (no room to grow). */
export function dockCursorForMagnify(input: {
  enabled: boolean;
  reducedMotion: boolean;
  cramped: boolean;
  cursor: number | null;
}): number | null {
  return input.enabled && !input.reducedMotion && !input.cramped ? input.cursor : null;
}

/** Magnification options for the dock, or null when the user turned it off.
 *  Constants are MacosDock's own (MAG_RANGE / MAG_MAX_SCALE). */
export function dockMagnifyOptions(magnify: boolean): { range: number; maxScale: number } | null {
  return magnify ? { range: DOCK_MAG_RANGE, maxScale: DOCK_MAG_MAX_SCALE } : null;
}

/** Read the legacy record out of a storage-like object without writing anything.
 *  Kept separate so a future migration can decide when to run it. */
export function readLegacyDockRecord(storage: StorageLike | null): unknown {
  if (!storage) return null;
  try {
    const raw = storage.getItem("sv:dock");
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

// --- One-shot legacy seed (prototype) ---------------------------------------
//
// v1 kept `sv:dock = { size: small|medium|large, magnify: boolean }` in its own
// key; this build stores `{ desktop, mobile, override, iosStyle, dockPosition,
// dockVisibility, dockGrouped, menuBarStats, menuBarAiUsage }` under `sv:shell`.
// The planner below says exactly what a seed would add, and the applier writes it
// into the existing shell row without touching any other key or field. It is not
// called from app code: nothing runs at startup, so behaviour and layout are
// unchanged.

export type DockPreferencePatch = { dockSize?: DockSizeChoice; dockMagnify?: boolean };

const shellRow = (value: unknown): Record<string, unknown> | null => record(value);

/** Fields a seed would add. An explicit v2 value always wins, including one that
 *  equals the default; only a field the row does not carry is seeded. */
export function planDockMigration(
  storedShellRow: unknown,
  legacyDock: unknown,
): { patch: DockPreferencePatch; changed: boolean } {
  const row = shellRow(storedShellRow);
  const patch: DockPreferencePatch = {};
  if (!row || !Object.hasOwn(row, "dockSize")) {
    const size = resolveDockSize(storedShellRow, legacyDock);
    if (size !== "auto") patch.dockSize = size;
  }
  if (!row || !Object.hasOwn(row, "dockMagnify")) {
    const magnify = resolveDockMagnify(storedShellRow, legacyDock);
    const legacy = record(legacyDock);
    // Only seed a flag the legacy record actually stated; the default is not a seed.
    if (typeof legacy?.magnify === "boolean") patch.dockMagnify = magnify;
  }
  return { patch, changed: Object.keys(patch).length > 0 };
}

/** Runs the seed against a storage-like object. Writes at most `sv:shell`, and
 *  only when there is something to add; every other key and field is preserved. */
export function applyDockMigration(storage: StorageLike | null): { changed: boolean; patch: DockPreferencePatch } {
  if (!storage) return { changed: false, patch: {} };
  let stored: unknown = null;
  try {
    const raw = storage.getItem("sv:shell");
    stored = raw ? JSON.parse(raw) : null;
  } catch {
    return { changed: false, patch: {} };
  }
  const legacy = readLegacyDockRecord(storage);
  const plan = planDockMigration(stored, legacy);
  if (!plan.changed) return plan;
  const row = shellRow(stored) ?? {};
  try {
    storage.setItem("sv:shell", JSON.stringify({ ...row, ...plan.patch }));
  } catch {
    return { changed: false, patch: {} };
  }
  return plan;
}
