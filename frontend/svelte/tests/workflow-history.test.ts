import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { conflictCopy, draftFromDetail, moveNodeInDraft, removeNodeFromDraft, serializeDraft } from "../src/lib/workflows/workflow-draft.ts";
import { createDraftHistory } from "../src/lib/workflows/workflow-history.ts";
import { normalizeGraphDetail } from "../src/lib/workflows/workflow-studio-api.ts";
import { fullServerGraph } from "./workflows-refactor-fixtures.ts";

const base = draftFromDetail(normalizeGraphDetail(fullServerGraph));
const nodeId = base.nodes[1]!.id;

test("undo restores a deleted node with its edges and redo removes it again", () => {
  const history = createDraftHistory();
  history.record(base);
  const removed = removeNodeFromDraft(base, nodeId);
  assert.ok(removed.edges.length < base.edges.length);
  const restored = history.undo(removed)!;
  assert.equal(serializeDraft(restored), serializeDraft(base));
  assert.equal(serializeDraft(history.redo(restored)!), serializeDraft(removed));
  assert.equal(history.redo(removed), null);
});

test("one drag is one undo step, and a new edit clears redo", () => {
  let clock = 0;
  const history = createDraftHistory(() => clock);
  let draft = base;
  for (let i = 1; i <= 30; i++) {
    clock += 16;
    history.record(draft, `move:${nodeId}`);
    draft = moveNodeInDraft(draft, nodeId, i * 10, 0);
  }
  assert.deepEqual(history.sizes(), { undo: 1, redo: 0 });
  assert.equal(serializeDraft(history.undo(draft)!), serializeDraft(base));
  history.record(base);
  assert.equal(history.sizes().redo, 0);
});

test("history stays bounded", () => {
  const history = createDraftHistory();
  for (let i = 0; i < 80; i++) history.record(moveNodeInDraft(base, nodeId, i, i));
  assert.equal(history.sizes().undo, 50);
});

test("the studio offers undo, a way out of a save conflict, an unload guard and live run updates", () => {
  const app = readFileSync(new URL("../src/lib/workflows/WorkflowsApp.svelte", import.meta.url), "utf8");
  const bar = readFileSync(new URL("../src/lib/workflows/WorkflowStudioToolbar.svelte", import.meta.url), "utf8");
  assert.match(app, /onbeforeunload/);
  assert.match(app, /pollLiveRun/);
  for (const prop of ["onUndo", "onRedo", "onSaveCopy", "onLoadLatest"]) {
    assert.ok(app.includes(prop) && bar.includes(prop), prop);
  }
});

test("a conflict copy is an inactive new workflow that keeps the edits", () => {
  const copy = conflictCopy({ ...base, status: "active", metadata: { ...base.metadata, fingerprint: "abc" } });
  assert.equal(copy.id, undefined);
  assert.equal(copy.status, "draft");
  assert.equal(copy.metadata.fingerprint, undefined);
  assert.deepEqual(copy.nodes, base.nodes);
});
