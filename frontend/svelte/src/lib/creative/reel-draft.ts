// The reel project survives a closed window or a reload. It stays in this browser.
import type { ReelProjectState } from "./reel-model.ts";

const KEY = "mso:reel-editor:draft";

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const has = (value: unknown, strings: string[], numbers: string[]) => isRecord(value)
  && strings.every((key) => typeof value[key] === "string") && numbers.every((key) => Number.isFinite(value[key]));

/** Null for anything that is not a whole project, so a damaged draft never breaks the editor. */
export function parseReelDraft(raw: string | null): ReelProjectState | null {
  let value: unknown;
  try { value = JSON.parse(raw ?? "null"); } catch { return null; }
  if (!isRecord(value) || !has(value, ["title", "aspect"], ["fps"]) || !has(value.audio, ["path"], ["volume"])) return null;
  const { clips, captions } = value;
  if (!Array.isArray(clips) || !clips.every((clip) => has(clip, ["id", "title", "path", "caption", "fit", "filter", "transition"], ["durationSec", "trimInSec", "trimOutSec"]))) return null;
  if (!Array.isArray(captions) || !captions.every((caption) => has(caption, ["id", "text", "position", "style"], ["startSec", "endSec", "fontSizePx"]))) return null;
  return value as unknown as ReelProjectState;
}

export function loadReelDraft(): ReelProjectState | null {
  try { return parseReelDraft(localStorage.getItem(KEY)); } catch { return null; }
}

export function saveReelDraft(project: ReelProjectState): boolean {
  try { localStorage.setItem(KEY, JSON.stringify(project)); return true; } catch { return false; }
}
