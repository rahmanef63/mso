export type FilesShortcutAction =
  | "back"
  | "forward"
  | "parent"
  | "cursorDown"
  | "cursorUp"
  | "activateSelected"
  | "quickLook"
  | "renameOrBatch"
  | "quickJump"
  | "commandPalette"
  | "focusAddress"
  | "focusFilter"
  | "newTab"
  | "closeTab"
  | "reopenTab"
  | "toggleSplit"
  | "toggleSplitVertical"
  | "toggleHidden"
  | "switchPane"
  | "undo"
  | "redo"
  | "escape";

export type ShortcutKeyEvent = {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  inEditable: boolean;
};

export function matchFilesShortcut(ev: ShortcutKeyEvent): FilesShortcutAction | null {
  const mod = ev.ctrlKey || ev.metaKey;
  const k = ev.key.toLowerCase();

  if (ev.key === "Escape") return "escape";
  if (mod && ev.shiftKey && !ev.altKey && k === "p") return "commandPalette";
  if (mod && !ev.altKey && k === "k") return "quickJump";
  if (mod && !ev.altKey && k === "l") return "focusAddress";

  if (ev.inEditable) return null;

  if (mod && !ev.altKey && k === "f") return "focusFilter";
  if (mod && ev.shiftKey && !ev.altKey && k === "s") return "toggleSplit";
  if (mod && ev.altKey && !ev.shiftKey && k === "s") return "toggleSplitVertical";
  if (mod && !ev.altKey && !ev.shiftKey && ev.key === ".") return "toggleHidden";
  if (mod && !ev.altKey && k === "z") return ev.shiftKey ? "redo" : "undo";
  if (mod && !ev.altKey && !ev.shiftKey && k === "y") return "redo";

  if (ev.altKey && !mod && ev.key === "ArrowLeft") return "back";
  if (ev.altKey && !mod && ev.key === "ArrowRight") return "forward";
  if (ev.altKey && !mod && ev.key === "ArrowUp") return "parent";
  if (ev.altKey && !mod && k === "t") return ev.shiftKey ? "reopenTab" : "newTab";
  if (ev.altKey && !mod && !ev.shiftKey && k === "w") return "closeTab";

  if (!mod && !ev.altKey) {
    if (ev.key === "F2") return "renameOrBatch";
    if (ev.key === "F6") return "switchPane";
    if (ev.key === "ArrowDown") return "cursorDown";
    if (ev.key === "ArrowUp") return "cursorUp";
    if (ev.key === "Enter") return "activateSelected";
    if (ev.key === " ") return "quickLook";
  }

  return null;
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as { tagName?: string; isContentEditable?: boolean };
  if (el.isContentEditable) return true;
  const tag = (el.tagName ?? "").toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

/**
 * Simple subsequence fuzzy matcher returning a numeric score (higher is better)
 * or null when the query does not match.
 */
export function fuzzyScore(query: string, candidate: string): number | null {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const text = candidate.toLowerCase();
  const exactIdx = text.indexOf(q);
  if (exactIdx !== -1) {
    const bonus = exactIdx === 0 ? 120 : text[exactIdx - 1] === "/" ? 90 : 50;
    return bonus + Math.max(0, 40 - exactIdx) - text.length * 0.1;
  }
  let qi = 0;
  let score = 0;
  let streak = 0;
  for (let i = 0; i < text.length && qi < q.length; i += 1) {
    if (text[i] === q[qi]) {
      qi += 1;
      streak += 1;
      const boundary = i === 0 || text[i - 1] === "/" || text[i - 1] === "-" || text[i - 1] === "_";
      score += 10 + streak * 4 + (boundary ? 12 : 0);
    } else {
      streak = 0;
    }
  }
  return qi === q.length ? score - text.length * 0.1 : null;
}

export type QuickJumpCandidate = {
  label: string;
  path: string;
  source: "folder" | "favorite" | "tab" | "history" | "search";
};

export function rankQuickJumpCandidates(
  query: string,
  candidates: readonly QuickJumpCandidate[],
  limit = 12,
): QuickJumpCandidate[] {
  const seen = new Set<string>();
  const scored: Array<{ item: QuickJumpCandidate; score: number }> = [];
  for (const item of candidates) {
    if (seen.has(item.path)) continue;
    seen.add(item.path);
    const labelScore = fuzzyScore(query, item.label);
    const pathScore = fuzzyScore(query, item.path);
    const best = labelScore === null
      ? pathScore
      : pathScore === null
        ? labelScore
        : Math.max(labelScore + 15, pathScore);
    if (best === null) continue;
    scored.push({ item, score: best });
  }
  scored.sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label));
  return scored.slice(0, limit).map((row) => row.item);
}
