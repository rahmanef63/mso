import assert from "node:assert/strict";
import { test } from "node:test";
import { commitEdit, liveEditKey, patchCaption, type LiveEdit } from "../src/lib/creative/reel-edits.ts";
import { createCaption, createTimelineClip, defaultReelProject, effectiveClipDuration } from "../src/lib/creative/reel-model.ts";
import { buildStoryboardExport, createHistory, patchClipTrim, splitClipAtTime, undoHistory } from "../src/lib/creative/reel-ops.ts";

test("splitting a trimmed video continues the source instead of replaying its start", () => {
  const clip = patchClipTrim(createTimelineClip({ title: "Shot", path: "~/shot.mp4", durationSec: 10 }), 2, 1);
  const [a, b] = splitClipAtTime([clip], clip.id, 3).clips;
  assert.deepEqual([a!.trimInSec, effectiveClipDuration(a!)], [2, 3]);
  assert.deepEqual([b!.trimInSec, b!.trimOutSec, effectiveClipDuration(b!)], [5, 1, 4]);
});

test("typing one title is a single undo step and keeps the earlier edits", () => {
  let stack = createHistory("start");
  let last: LiveEdit | null = null;
  const edit = (next: string, key: string | null, now: number) => { ({ stack, last } = commitEdit(stack, next, last, key, now)); };
  edit("deleted clip", null, 0);
  const key = liveEditKey("clip:1", { title: "x" });
  for (let i = 0; i < 60; i += 1) edit(`title ${i}`, key, 100 + i * 100);
  assert.equal(stack.past.length, 2);
  assert.equal(undoHistory(stack).present, "deleted clip");
  edit("later", key, 60_000);
  assert.equal(stack.past.length, 3);
  assert.equal(liveEditKey("clip:1", { transition: "fade" }), null);
});

test("caption timing never inverts", () => {
  const caption = createCaption({ text: "Hi", startSec: 1, endSec: 4 });
  const later = patchCaption(caption, { startSec: 10 });
  assert.deepEqual([later.startSec, later.endSec], [10, 13]);
  assert.equal(patchCaption(caption, { endSec: 0 }).endSec, 1.5);
  assert.equal(patchCaption(caption, { startSec: 2 }).endSec, 4);
});

test("storyboard export keeps the address of a stock clip", () => {
  const project = defaultReelProject();
  project.clips = [createTimelineClip({ title: "Stock", externalUrl: "https://images.example.com/a.jpg" })];
  assert.equal(buildStoryboardExport(project).tracks.video[0]!.externalUrl, "https://images.example.com/a.jpg");
});
