import type { HistoryStack, ReelCaption } from "./reel-model.ts";
import { pushHistory } from "./reel-ops.ts";

const MERGE_WINDOW_MS = 1_000;
/** Fields that commit on every keystroke or slider step. */
const LIVE_FIELDS: ReadonlySet<string> = new Set(["title", "path", "caption", "text", "fontSizePx", "volume"]);

export type LiveEdit = { key: string; at: number };

/** Names a live field edit so consecutive ones merge, or null for a discrete action. */
export function liveEditKey(scope: string, patch: object): string | null {
  const fields = Object.keys(patch);
  return fields.some((field) => LIVE_FIELDS.has(field)) ? `${scope}:${fields.join()}` : null;
}

/** Typing one title is one undo step; otherwise it would push every older edit out of the history. */
export function commitEdit<T>(
  stack: HistoryStack<T>, next: T, last: LiveEdit | null, key: string | null, now: number,
): { stack: HistoryStack<T>; last: LiveEdit | null } {
  const merge = key !== null && last?.key === key && now - last.at < MERGE_WINDOW_MS;
  return {
    stack: merge ? { ...stack, present: next, future: [] } : pushHistory(stack, next),
    last: key === null ? null : { key, at: now },
  };
}

/** A caption always lasts at least half a second; moving its start keeps its length. */
export function patchCaption(caption: ReelCaption, patch: Partial<ReelCaption>): ReelCaption {
  const startSec = Math.max(0, patch.startSec ?? caption.startSec);
  const wantedEnd = patch.endSec
    ?? (startSec + 0.5 > caption.endSec ? startSec + caption.endSec - caption.startSec : caption.endSec);
  const endSec = Math.round(Math.max(startSec + 0.5, wantedEnd) * 10) / 10;
  return { ...caption, ...patch, startSec, endSec };
}
