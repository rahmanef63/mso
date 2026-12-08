export type UndoMovePair = {
  from: string;
  to: string;
};

export type FilesUndoEntry =
  | { kind: "rename"; dir: string; pairs: UndoMovePair[]; label: string }
  | { kind: "move"; pairs: UndoMovePair[]; label: string };

export type FilesUndoStack = {
  undo: FilesUndoEntry[];
  redo: FilesUndoEntry[];
};

const MAX_UNDO_DEPTH = 50;

export function createUndoStack(): FilesUndoStack {
  return { undo: [], redo: [] };
}

export function pushUndoEntry(
  stack: FilesUndoStack,
  entry: FilesUndoEntry,
): FilesUndoStack {
  if (entry.pairs.length === 0) return stack;
  return {
    undo: [...stack.undo, entry].slice(-MAX_UNDO_DEPTH),
    redo: [],
  };
}

export function invertUndoEntry(entry: FilesUndoEntry): FilesUndoEntry {
  const invertedPairs = [...entry.pairs]
    .reverse()
    .map((pair) => ({ from: pair.to, to: pair.from }));
  if (entry.kind === "rename") {
    return { kind: "rename", dir: entry.dir, pairs: invertedPairs, label: entry.label };
  }
  return { kind: "move", pairs: invertedPairs, label: entry.label };
}

export function popUndo(
  stack: FilesUndoStack,
): { entry: FilesUndoEntry; nextStack: FilesUndoStack } | null {
  if (stack.undo.length === 0) return null;
  const entry = stack.undo[stack.undo.length - 1];
  return {
    entry,
    nextStack: {
      undo: stack.undo.slice(0, -1),
      redo: [...stack.redo, entry].slice(-MAX_UNDO_DEPTH),
    },
  };
}

export function popRedo(
  stack: FilesUndoStack,
): { entry: FilesUndoEntry; nextStack: FilesUndoStack } | null {
  if (stack.redo.length === 0) return null;
  const entry = stack.redo[stack.redo.length - 1];
  return {
    entry,
    nextStack: {
      undo: [...stack.undo, entry].slice(-MAX_UNDO_DEPTH),
      redo: stack.redo.slice(0, -1),
    },
  };
}

export function normalizeUndoStack(raw: unknown): FilesUndoStack {
  if (!raw || typeof raw !== "object") return createUndoStack();
  const rec = raw as Partial<FilesUndoStack>;
  const parseList = (list: unknown): FilesUndoEntry[] => {
    if (!Array.isArray(list)) return [];
    const out: FilesUndoEntry[] = [];
    for (const item of list.slice(-MAX_UNDO_DEPTH)) {
      if (!item || typeof item !== "object") continue;
      const e = item as Partial<FilesUndoEntry>;
      if (typeof e.label !== "string" || !Array.isArray(e.pairs)) continue;
      const pairs = e.pairs.filter(
        (p): p is UndoMovePair =>
          Boolean(p && typeof p === "object" && typeof p.from === "string" && typeof p.to === "string"),
      );
      if (pairs.length === 0) continue;
      if (e.kind === "rename" && typeof (e as { dir?: unknown }).dir === "string") {
        out.push({ kind: "rename", dir: (e as { dir: string }).dir, pairs, label: e.label });
      } else if (e.kind === "move") {
        out.push({ kind: "move", pairs, label: e.label });
      }
    }
    return out;
  };
  return { undo: parseList(rec.undo), redo: parseList(rec.redo) };
}
