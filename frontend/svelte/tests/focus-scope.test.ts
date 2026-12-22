import assert from "node:assert/strict";
import { test } from "node:test";
import { wrapIndex } from "../src/lib/shell/focus-scope.ts";
import { createWindowStore, resolvesHomePath } from "../src/lib/shell/window-store.ts";

test("Tab wraps at both ends of a modal and pulls stray focus back in", () => {
  assert.equal(wrapIndex(3, 2, false), 0);
  assert.equal(wrapIndex(3, 0, true), 2);
  assert.equal(wrapIndex(3, 1, false), null);
  assert.equal(wrapIndex(3, -1, false), 0);
  assert.equal(wrapIndex(3, -1, true), 2);
  assert.equal(wrapIndex(0, -1, false), null);
});

test("resolving ~ replaces the history entry, a real folder change does not", () => {
  const store = createWindowStore();
  const files = store.openWindow("files", "Files", undefined, "~", { multi: true });
  const home = store.getState();
  store.setWindowPayload(files, "/home/demo");
  const resolved = store.getState();
  assert.equal(resolvesHomePath(home, resolved), true);
  store.setWindowPayload(files, "/home/demo/docs");
  assert.equal(resolvesHomePath(resolved, store.getState()), false);
  const before = store.getState();
  store.openWindow("editor", "Code Editor", undefined, "/a.ts", { multi: true });
  assert.equal(resolvesHomePath(before, store.getState()), false);
});
