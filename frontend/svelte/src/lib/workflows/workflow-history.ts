import { cloneDraft, serializeDraft } from "./workflow-draft.ts";
import type { WorkflowGraphDraft } from "./workflow-types.ts";

const LIMIT = 50, COALESCE_MS = 800;

/**
 * Bounded undo history for the canvas draft. Edits that share a tag within a short
 * interval (a drag, typing in one field) collapse into one step.
 */
export function createDraftHistory(now: () => number = Date.now) {
  let past: WorkflowGraphDraft[] = [], future: WorkflowGraphDraft[] = [];
  let lastTag = "", lastAt = 0;

  function reset() { past = []; future = []; lastTag = ""; }

  /** Call with the draft as it was before the edit. */
  function record(before: WorkflowGraphDraft, tag = "") {
    const at = now();
    const same = tag !== "" && tag === lastTag && at - lastAt < COALESCE_MS && past.length > 0;
    lastTag = tag; lastAt = at; future = [];
    if (!same) past = [...past, cloneDraft(before)].slice(-LIMIT);
  }

  function step(from: WorkflowGraphDraft[], to: WorkflowGraphDraft[], current: WorkflowGraphDraft) {
    lastTag = "";
    const present = serializeDraft(current);
    // Skip steps that recorded no visible change, such as a click that moved a node by zero pixels.
    while (from.length) {
      const next = from.pop()!;
      if (serializeDraft(next) === present) continue;
      to.push(cloneDraft(current));
      return next;
    }
    return null;
  }

  return {
    reset, record,
    undo: (current: WorkflowGraphDraft) => step(past, future, current),
    redo: (current: WorkflowGraphDraft) => step(future, past, current),
    sizes: () => ({ undo: past.length, redo: future.length }),
  };
}
