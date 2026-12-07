import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { mediaPageDelta, shouldPageMediaKey } from "../src/lib/media/media-keys.ts";

/**
 * v1 paged with useFocusedHotkey(winId, ...), so arrows only worked while the
 * viewer's own window was focused. These cases lock the v2 policy to the same
 * contract while keeping the old unframed behaviour and the form guard.
 */
test("arrows page only in the focused window", () => {
  assert.equal(shouldPageMediaKey({ key: "ArrowLeft", modified: false, frameFocused: "true" }), true);
  assert.equal(shouldPageMediaKey({ key: "ArrowRight", modified: false, frameFocused: "true" }), true);
  assert.equal(shouldPageMediaKey({ key: "ArrowRight", modified: false, frameFocused: "false" }), false);
  assert.equal(shouldPageMediaKey({ key: "ArrowLeft", modified: false, frameFocused: "false" }), false);
  // Unknown focus state keeps the old behaviour instead of guessing.
  assert.equal(shouldPageMediaKey({ key: "ArrowRight", modified: false, frameFocused: undefined }), true);
  assert.equal(shouldPageMediaKey({ key: "ArrowRight", modified: false, frameFocused: null }), true);
});

test("other keys and modifier chords never page", () => {
  for (const key of ["Enter", "ArrowUp", "ArrowDown", "a", " "]) {
    assert.equal(shouldPageMediaKey({ key, modified: false, frameFocused: "true" }), false, key);
  }
  assert.equal(shouldPageMediaKey({ key: "ArrowRight", modified: true, frameFocused: "true" }), false);
});

test("form fields and contenteditable keep their own arrow keys", () => {
  for (const targetTag of ["INPUT", "TEXTAREA", "SELECT", "input", "select"]) {
    assert.equal(shouldPageMediaKey({ key: "ArrowRight", modified: false, targetTag, frameFocused: "true" }), false, targetTag);
  }
  assert.equal(
    shouldPageMediaKey({ key: "ArrowRight", modified: false, targetTag: "DIV", targetEditable: true, frameFocused: "true" }),
    false,
  );
  assert.equal(
    shouldPageMediaKey({ key: "ArrowRight", modified: false, targetTag: "DIV", targetEditable: false, frameFocused: "true" }),
    true,
  );
});

test("the paging step is non-zero only for a handled arrow", () => {
  assert.equal(mediaPageDelta({ key: "ArrowLeft", modified: false, frameFocused: "true" }), -1);
  assert.equal(mediaPageDelta({ key: "ArrowRight", modified: false, frameFocused: "true" }), 1);
  assert.equal(mediaPageDelta({ key: "ArrowRight", modified: false, frameFocused: "false" }), 0);
  assert.equal(mediaPageDelta({ key: "ArrowLeft", modified: true, frameFocused: "true" }), 0);
  assert.equal(mediaPageDelta({ key: "ArrowLeft", modified: false, targetTag: "INPUT", frameFocused: "true" }), 0);
  assert.equal(mediaPageDelta({ key: "ArrowUp", modified: false, frameFocused: "true" }), 0);
});

test("the viewer swallows a handled arrow so the page does not also scroll", () => {
  const app = readFileSync(
    fileURLToPath(new URL("../src/lib/media/MediaViewerApp.svelte", import.meta.url)),
    "utf8",
  );
  assert.match(app, /if \(delta === 0\) return;/);
  assert.match(app, /event\.preventDefault\(\);\s*\n\s*step\(delta\);/);
});
