import { tick } from "svelte";
import {
  addNodeToDraft, connectEdgeInDraft, draftFromDetail, removeEdgeFromDraft, removeNodeFromDraft, serializeDraft,
} from "./workflow-draft.ts";
import { createDraftHistory } from "./workflow-history.ts";
import type { WorkflowGraphDetail, WorkflowGraphDraft, WorkflowPaletteItem } from "./workflow-types.ts";

/** The canvas draft, its selection and its undo history. Every user edit goes through `edit`. */
export class WorkflowEditor {
  draft = $state<WorkflowGraphDraft | null>(null);
  nodeId = $state<string | null>(null);
  edgeId = $state<string | null>(null);
  canUndo = $state(false);
  canRedo = $state(false);
  node = $derived(this.draft?.nodes.find((n) => n.id === this.nodeId) ?? null);
  edge = $derived(this.draft?.edges.find((e) => e.id === this.edgeId) ?? null);
  #history = createDraftHistory();

  /** Opens another graph: nothing carries over. */
  open(target: WorkflowGraphDetail | null) {
    this.draft = target ? draftFromDetail(target) : null;
    this.select(null, null);
    this.#history.reset();
    this.#sync();
  }

  /** Adopts what the host stored without losing the selection or the undo steps. */
  saved(target: WorkflowGraphDetail) {
    this.draft = draftFromDetail(target);
    this.#keepSelection();
  }

  select(nodeId: string | null, edgeId: string | null) { this.nodeId = nodeId; this.edgeId = edgeId; }

  edit(change: (draft: WorkflowGraphDraft) => WorkflowGraphDraft, tag = "") {
    if (!this.draft) return;
    const next = change(this.draft);
    if (serializeDraft(next) === serializeDraft(this.draft)) return;
    this.#history.record(this.draft, tag);
    this.draft = next;
    this.#keepSelection();
    this.#sync();
  }

  undo() { this.#step("undo"); }
  redo() { this.#step("redo"); }

  addNode(item: WorkflowPaletteItem) {
    let id = this.nodeId;
    this.edit((draft) => { const added = addNodeToDraft(draft, item, id); id = added.node.id; return added.draft; });
    this.select(id, null);
  }

  /** Returns the reason when the connection is not allowed. */
  connect(source: string, target: string, handle?: string): string | undefined {
    if (!this.draft) return;
    const result = connectEdgeInDraft(this.draft, source, target, handle);
    if (result.error) return result.error;
    this.edit(() => result.draft);
    this.select(null, result.edge?.id ?? null);
  }

  removeNode(id: string) { this.edit((draft) => removeNodeFromDraft(draft, id)); }
  removeEdge(id: string) { this.edit((draft) => removeEdgeFromDraft(draft, id)); }
  /** Focus falls to the page when the focused node disappears; `host` keeps the shortcuts reachable. */
  removeSelection(host?: HTMLElement) {
    if (this.nodeId) this.removeNode(this.nodeId);
    else if (this.edgeId) this.removeEdge(this.edgeId);
    void tick().then(() => { if (document.activeElement === document.body) host?.focus({ preventScroll: true }); });
  }

  #step(direction: "undo" | "redo") {
    const next = this.draft && this.#history[direction](this.draft);
    if (next) this.draft = next;
    this.#keepSelection();
    this.#sync();
  }
  #keepSelection() {
    if (!this.node) this.nodeId = null;
    if (!this.edge) this.edgeId = null;
  }
  #sync() {
    const { undo, redo } = this.#history.sizes();
    this.canUndo = undo > 0;
    this.canRedo = redo > 0;
  }
}

/** Ctrl/Cmd+Z, with Shift+Z or Y for redo. Text fields keep their own undo. */
export function undoShortcut(ev: KeyboardEvent, editor: WorkflowEditor) {
  if (!(ev.ctrlKey || ev.metaKey) || ev.altKey || (ev.target as HTMLElement).closest("input, textarea, select")) return;
  const key = ev.key.toLowerCase();
  if (key !== "z" && key !== "y") return;
  ev.preventDefault();
  if (key === "y" || ev.shiftKey) editor.redo();
  else editor.undo();
}
