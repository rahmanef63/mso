import { getShellStorage, type StorageLike } from "./shell-prefs-store.ts";

export type IconPoint = { x: number; y: number };

/** Free desktop placement. Separate from the reorder list so a dropped icon
 *  keeps the spot the pointer released, the way a desktop keeps an icon. */
export const DESKTOP_ICON_POS_KEY = "mso:desktop-icon-pos";

export const ICON_CELL_W = 88;
export const ICON_CELL_H = 96;
export const ICON_ROWS = 6;

export function gridPoint(
  index: number,
  cellW = ICON_CELL_W,
  cellH = ICON_CELL_H,
  rows = ICON_ROWS,
): IconPoint {
  const col = Math.floor(index / rows);
  const row = index % rows;
  return { x: col * cellW, y: row * cellH };
}

export function defaultIconPositions(apps: readonly string[]): Record<string, IconPoint> {
  const points: Record<string, IconPoint> = {};
  apps.forEach((app, index) => {
    points[app] = gridPoint(index);
  });
  return points;
}

function isPoint(value: unknown): value is IconPoint {
  if (!value || typeof value !== "object") return false;
  const point = value as { x?: unknown; y?: unknown };
  return typeof point.x === "number" && typeof point.y === "number"
    && Number.isFinite(point.x) && Number.isFinite(point.y)
    && Math.abs(point.x) <= Number.MAX_SAFE_INTEGER && Math.abs(point.y) <= Number.MAX_SAFE_INTEGER;
}

/** Saved spots win. Missing or junk entries fall back to the column grid. */
export function normalizeIconPositions(raw: unknown, apps: readonly string[]): Record<string, IconPoint> {
  const next = defaultIconPositions(apps);
  if (!raw || typeof raw !== "object") return next;
  const record = raw as Record<string, unknown>;
  for (const app of apps) {
    const value = record[app];
    if (!isPoint(value)) continue;
    next[app] = { x: Math.round(value.x), y: Math.round(value.y) };
  }
  return next;
}

export function clampIconPoint(
  point: IconPoint,
  bounds: { w: number; h: number },
  cellW = ICON_CELL_W,
  cellH = ICON_CELL_H,
): IconPoint {
  const maxX = Math.max(0, bounds.w - cellW);
  const maxY = Math.max(0, bounds.h - cellH);
  return {
    x: Math.round(Math.min(maxX, Math.max(0, point.x))),
    y: Math.round(Math.min(maxY, Math.max(0, point.y))),
  };
}

/** Only spots the user actually dropped. Missing icons stay on the live grid. */
export function readSavedIconPositions(apps: readonly string[], storage?: StorageLike | null): Record<string, IconPoint> {
  const target = storage === undefined ? getShellStorage() : storage;
  if (!target) return {};
  try {
    const raw = target.getItem(DESKTOP_ICON_POS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const record = parsed as Record<string, unknown>;
    const next: Record<string, IconPoint> = {};
    for (const app of apps) {
      const value = record[app];
      if (!isPoint(value)) continue;
      next[app] = { x: Math.round(value.x), y: Math.round(value.y) };
    }
    return next;
  } catch {
    return {};
  }
}

export function readDesktopIconPositions(apps: readonly string[], storage?: StorageLike | null): Record<string, IconPoint> {
  const target = storage === undefined ? getShellStorage() : storage;
  if (!target) return defaultIconPositions(apps);
  try {
    const raw = target.getItem(DESKTOP_ICON_POS_KEY);
    if (!raw) return defaultIconPositions(apps);
    return normalizeIconPositions(JSON.parse(raw), apps);
  } catch {
    return defaultIconPositions(apps);
  }
}

export type ScreenRect = { x: number; y: number; w: number; h: number };

/** Pointer drag box. Either corner may be the start. */
export function dragRect(x0: number, y0: number, x1: number, y1: number): ScreenRect {
  return {
    x: Math.min(x0, x1),
    y: Math.min(y0, y1),
    w: Math.abs(x1 - x0),
    h: Math.abs(y1 - y0),
  };
}

export function rectsOverlap(a: ScreenRect, b: ScreenRect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

export function writeDesktopIconPositions(
  points: Record<string, IconPoint>,
  storage?: StorageLike | null,
): boolean {
  const target = storage === undefined ? getShellStorage() : storage;
  if (!target) return false;
  try {
    target.setItem(DESKTOP_ICON_POS_KEY, JSON.stringify(points));
    return true;
  } catch {
    return false;
  }
}

/** Preserve the requested drop point. A shortcut already there takes the
 * vacated cell, or the next free row if several tiles were displaced. */
export function placeShortcuts(
  layout: Record<string, IconPoint>,
  origins: Record<string, IconPoint>,
): Record<string, IconPoint> {
  const result = { ...layout };
  const occupied: IconPoint[] = [];
  const free = (point: IconPoint) => occupied.every(other =>
    Math.abs(other.x - point.x) >= ICON_CELL_W || Math.abs(other.y - point.y) >= ICON_CELL_H);
  const pending: string[] = [];
  const moving = Object.keys(origins);
  for (const app of [...moving, ...Object.keys(layout).filter(app => !Object.hasOwn(origins, app))]) {
    if (!layout[app]) continue;
    if (free(layout[app])) occupied.push(layout[app]);
    else pending.push(app);
  }
  const vacated = Object.values(origins);
  for (const app of pending) {
    const point = vacated.find(free) ?? {
      x: layout[app].x,
      y: Math.max(0, ...occupied.map(item => item.y + ICON_CELL_H)),
    };
    result[app] = point;
    occupied.push(point);
  }
  return result;
}
