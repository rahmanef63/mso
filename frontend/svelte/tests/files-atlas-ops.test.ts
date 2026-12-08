import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addShelfItems, canDeliverShelfItem, normalizeShelfItems, removeShelfItem,
} from "../src/lib/files/files-shelf.ts";
import {
  buildSafeRenameSteps, canApplyBatchRename, computeBatchRenamePlan, defaultBatchRenameSpec,
} from "../src/lib/files/files-batch-rename.ts";
import {
  createUndoStack, invertUndoEntry, normalizeUndoStack, popRedo, popUndo, pushUndoEntry,
} from "../src/lib/files/files-undo.ts";
import {
  executeBatchRename, executeShelfTransfer, executeUndoEntry,
} from "../src/lib/files/files-atlas-ops.ts";

const signal = new AbortController().signal;
const bridge = { surface: "web" as const, apiBaseOrigin: null };

test("Drop Zone shelf deduplicates, blocks self-folder transfer, and delivers via fs API", async () => {
  let shelf = addShelfItems([], "/srv/a", [
    { name: "report.md", kind: "file" },
    { name: "assets", kind: "dir" },
  ]);
  shelf = addShelfItems(shelf, "/srv/a", [{ name: "report.md", kind: "file" }]);
  assert.equal(shelf.length, 2);

  assert.equal(canDeliverShelfItem(shelf[0], "/srv/a", "move").ok, false);
  assert.equal(canDeliverShelfItem(shelf[0], "/srv/a", "copy").ok, true);
  assert.equal(canDeliverShelfItem(shelf[1], "/srv/a/assets/sub", "copy").ok, false);

  const calls: Array<{ url: string; body: { from: string; to: string } }> = [];
  const fetcher: typeof fetch = async (input, init) => {
    calls.push({ url: String(input), body: JSON.parse(String(init?.body)) });
    return Response.json({ ok: true });
  };
  const moved = await executeShelfTransfer("move", shelf, "/srv/b", signal, fetcher, bridge);
  assert.equal(moved.transferred.length, 2);
  assert.equal(moved.failed.length, 0);
  assert.equal(calls[0].url, "/api/v1/fs/move");
  assert.deepEqual(calls[0].body, { from: "/srv/a/report.md", to: "/srv/b/report.md" });

  shelf = removeShelfItem(shelf, "/srv/a/report.md");
  assert.equal(shelf.length, 1);
  assert.equal(normalizeShelfItems(shelf).length, 1);
});

test("batch rename plans find, prefix, suffix, numbering, collision detection and cycle-safe steps", async () => {
  const dirNames = ["a.txt", "b.txt", "taken.txt"];

  const findRows = computeBatchRenamePlan(["a.txt", "b.txt"], dirNames, {
    ...defaultBatchRenameSpec(), mode: "find", findText: ".txt", replaceText: ".md",
  });
  assert.equal(canApplyBatchRename(findRows), true);
  assert.deepEqual(findRows.map((r) => r.to), ["a.md", "b.md"]);

  const suffixRows = computeBatchRenamePlan(["a.txt", "b.txt"], dirNames, {
    ...defaultBatchRenameSpec(), mode: "suffix", affix: "-v2", keepExtension: true,
  });
  assert.deepEqual(suffixRows.map((r) => r.to), ["a-v2.txt", "b-v2.txt"]);

  const numberRows = computeBatchRenamePlan(["a.txt", "b.txt"], dirNames, {
    ...defaultBatchRenameSpec(), mode: "number", baseName: "shot", startIndex: 1, padWidth: 3, separator: "_", keepExtension: true,
  });
  assert.deepEqual(numberRows.map((r) => r.to), ["shot_001.txt", "shot_002.txt"]);

  const collide = computeBatchRenamePlan(["a.txt"], dirNames, {
    ...defaultBatchRenameSpec(), mode: "find", findText: "a", replaceText: "taken",
  });
  assert.equal(collide[0].issue, "collision");
  assert.equal(canApplyBatchRename(collide), false);

  const invalid = computeBatchRenamePlan(["a.txt"], dirNames, {
    ...defaultBatchRenameSpec(), mode: "prefix", affix: "../",
  });
  assert.equal(invalid[0].issue, "invalid");
  assert.equal(canApplyBatchRename(invalid), false);

  const swapRows = [
    { from: "a.txt", to: "b.txt", changed: true, issue: "ok" as const },
    { from: "b.txt", to: "a.txt", changed: true, issue: "ok" as const },
  ];
  const steps = buildSafeRenameSteps(swapRows, ["a.txt", "b.txt"]);
  assert.equal(steps.length, 3);
  assert.ok(steps[0].to.startsWith(".mso-rename-tmp-"));

  const moved: Array<{ from: string; to: string }> = [];
  const res = await executeBatchRename("/srv/work", steps, signal, async (_input, init) => {
    moved.push(JSON.parse(String(init?.body)));
    return Response.json({ ok: true });
  }, bridge);
  assert.equal(res.applied.length, 3);
  assert.equal(res.failed.length, 0);
  assert.equal(moved.length, 3);
});

test("undo and redo stack inverts multi-step operations and replays via fs move API", async () => {
  let stack = createUndoStack();
  stack = pushUndoEntry(stack, {
    kind: "rename",
    dir: "/srv/work",
    pairs: [
      { from: "a.txt", to: "tmp.txt" },
      { from: "b.txt", to: "a.txt" },
      { from: "tmp.txt", to: "b.txt" },
    ],
    label: "Swap files",
  });
  const popped = popUndo(stack);
  assert.ok(popped);
  const inverted = invertUndoEntry(popped.entry);
  assert.deepEqual(inverted.pairs, [
    { from: "b.txt", to: "tmp.txt" },
    { from: "a.txt", to: "b.txt" },
    { from: "tmp.txt", to: "a.txt" },
  ]);

  const seen: Array<{ from: string; to: string }> = [];
  const execRes = await executeUndoEntry(inverted, signal, async (_input, init) => {
    seen.push(JSON.parse(String(init?.body)));
    return Response.json({ ok: true });
  }, bridge);
  assert.equal(execRes.applied, 3);
  assert.equal(seen[0].from, "/srv/work/b.txt");
  assert.equal(seen[0].to, "/srv/work/tmp.txt");

  const redone = popRedo(popped.nextStack);
  assert.ok(redone);
  assert.equal(redone.entry.label, "Swap files");
  assert.equal(normalizeUndoStack(redone.nextStack).undo.length, 1);
});
