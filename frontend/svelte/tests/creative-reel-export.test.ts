import assert from "node:assert/strict";
import test from "node:test";
import { parseReelDraft } from "../src/lib/creative/reel-draft.ts";
import { reelFrameSize, wrapWords } from "../src/lib/creative/reel-frame.ts";
import { createTimelineClip, defaultReelProject } from "../src/lib/creative/reel-model.ts";
import { resolveTimelineClipAtTime } from "../src/lib/creative/reel-ops.ts";
import { clipSource, reelVideoExtension, reelVideoType } from "../src/lib/creative/reel-render.ts";

test("a draft comes back whole, and a damaged one is ignored", () => {
  const project = defaultReelProject();
  assert.deepEqual(parseReelDraft(JSON.stringify(project)), project);
  for (const bad of [null, "", "{", "[]", "{}", JSON.stringify({ ...project, clips: [{}] }), JSON.stringify({ ...project, audio: null })]) {
    assert.equal(parseReelDraft(bad), null);
  }
});

test("the export picks a format the browser can record and names the file after it", () => {
  assert.equal(reelVideoType((type) => type.includes("vp8")), "video/webm;codecs=vp8,opus");
  assert.equal(reelVideoType((type) => type === "video/mp4"), "video/mp4");
  assert.equal(reelVideoType(() => false), null);
  assert.equal(reelVideoExtension("video/mp4;codecs=avc1"), "mp4");
  assert.equal(reelVideoExtension("video/webm;codecs=vp9"), "webm");
});

test("clips resolve to host media, a stock image, or a title card", () => {
  assert.equal(clipSource(createTimelineClip({ title: "a", path: "/w/a.mp4" }))?.kind, "video");
  assert.deepEqual(clipSource(createTimelineClip({ title: "b", externalUrl: "https://img.example/b" })), { url: "https://img.example/b", kind: "image", external: true });
  assert.equal(clipSource(createTimelineClip({ title: "c" })), null);
});

test("transitions move with every exported frame", () => {
  const { clips } = defaultReelProject();
  const at = (frame: number) => resolveTimelineClipAtTime(clips, 4 + frame / 30, 30)?.transitionProgress ?? 0;
  assert.ok(at(1) < at(2) && at(2) < at(3));
});

test("captions wrap and frames keep the chosen shape", () => {
  assert.deepEqual(wrapWords("one two three", (line) => line.length <= 7), ["one two", "three"]);
  assert.deepEqual(wrapWords("unbreakable", () => false), ["unbreakable"]);
  assert.deepEqual(reelFrameSize("9:16"), { width: 540, height: 960 });
});
