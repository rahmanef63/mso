// Widget state in a browser backup: known configuration only.
//
// v1 and v2 both keep the desktop widget set in `mso:desktop-widgets`, so unlike
// the dock record this needs no cross-key mapping, only validation. A file may
// carry on/enabled/sizes; free-drag `positions` is not imported (it belongs to the
// browser that saved it), and an import never drops the positions already stored.
import { isWidgetId, isWidgetSize, WIDGET_STORAGE_KEY, normalizeWidgetState, type WidgetState } from "../shell/widget-registry.ts";

export const WIDGET_BACKUP_KEY = WIDGET_STORAGE_KEY;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** The widget fields a file states, normalized to this build's ids and sizes.
 *  Null when the record carries none of them, so an unusable entry is skipped
 *  instead of writing a default-looking desktop. */
export function widgetBackupPatch(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  const state: WidgetState = normalizeWidgetState(parsed);
  // Only a value this build actually accepts counts as "stated". Counting the
  // normalized result would be wrong: normalization fills the default trio when
  // the file says nothing, which would make an empty record look valid.
  const on = parsed.on === true || parsed.on === false || parsed.on === "0" || parsed.on === "1";
  const enabled = Array.isArray(parsed.enabled) && parsed.enabled.some(isWidgetId);
  const sizes = isRecord(parsed.sizes)
    && Object.entries(parsed.sizes).some(([id, value]) => isWidgetId(id) && isWidgetSize(value));
  if (!on && !enabled && !sizes) return null;
  return JSON.stringify({ on: state.on, enabled: state.enabled, sizes: state.sizes });
}

/** Keeps the coordinates the browser already had; an import only moves the
 *  configuration fields, exactly like the app's own writer. */
export function mergeWidgetIntoStored(patchJson: string, storedRaw: string | null): string {
  let patch: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(patchJson);
    if (isRecord(parsed)) patch = parsed;
  } catch {
    patch = {};
  }
  let positions: unknown = undefined;
  if (storedRaw) {
    try {
      const stored: unknown = JSON.parse(storedRaw);
      if (isRecord(stored) && isRecord(stored.positions)) positions = stored.positions;
    } catch {
      positions = undefined;
    }
  }
  return JSON.stringify(positions ? { ...patch, positions } : patch);
}

export type WidgetImport = { entries: [string, unknown][]; patch: string | null; invalid: boolean };

/** Pulls the widget record out of a file's entries; everything else passes through. */
export function takeWidget(entries: readonly [string, unknown][]): WidgetImport {
  let patch: string | null = null;
  let invalid = false;
  const kept: [string, unknown][] = [];
  for (const entry of entries) {
    if (entry[0] !== WIDGET_BACKUP_KEY) { kept.push(entry as [string, unknown]); continue; }
    patch = widgetBackupPatch(entry[1]);
    if (patch === null) invalid = true;
  }
  return { entries: kept, patch, invalid };
}

/** Queues the validated widget row for the restore step. */
export function finishWidget(
  job: WidgetImport,
  keys: Record<string, string>,
  accepted: string[],
  skipped: { key: string; reason: string }[],
): void {
  if (job.invalid) skipped.push({ key: WIDGET_BACKUP_KEY, reason: "invalid" });
  if (!job.patch) return;
  keys[WIDGET_BACKUP_KEY] = job.patch;
  if (!accepted.includes(WIDGET_BACKUP_KEY)) accepted.push(WIDGET_BACKUP_KEY);
}
