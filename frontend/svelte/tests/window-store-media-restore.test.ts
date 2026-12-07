import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createWindowStore,
  extractPathPayload,
  hydrateLayout,
  serializeLayout,
} from "../src/lib/shell/window-store.ts";

// Restore -> reopen path. This is the ordinary migration case: after the shell
// restores persisted windows from its layout, Files opens another media file.
// The viewer is reused, the new path replaces the old one, and a restored
// minimized window comes back visible. No mock: shipping store functions only.

function restored(path: string, minimized = false) {
  const store = createWindowStore();
  const id = store.openWindow("media", "Media Viewer", undefined, path);
  if (minimized) store.minimizeWindow(id);
  const next = createWindowStore(hydrateLayout(serializeLayout(store.getState())));
  return { store: next, id };
}

test("a restored media window is reused when Files opens another file", () => {
  const { store, id } = restored("/media/first.png");
  assert.equal(extractPathPayload(store.getState().windows[id]?.payload), "/media/first.png");

  const again = store.openWindow("media", "Media Viewer", undefined, "/media/table.csv");
  const state = store.getState();
  assert.equal(again, id, "reopen must reuse the restored window");
  assert.equal(extractPathPayload(state.windows[id]?.payload), "/media/table.csv");
  assert.equal(state.order.length, 1);
  assert.equal(state.focused, id);
});

test("reopening a restored minimized media window brings it back", () => {
  const { store, id } = restored("/media/first.png", true);
  assert.equal(store.getState().windows[id]?.minimized, true);

  store.openWindow("media", "Media Viewer", undefined, "/media/notes.md");
  const win = store.getState().windows[id];
  assert.equal(win?.minimized, false);
  assert.equal(extractPathPayload(win?.payload), "/media/notes.md");
});

test("a restored legacy payload is replaced by the next string handoff", () => {
  const store = createWindowStore();
  const id = store.openWindow("media", "Media Viewer", undefined, {
    path: "/media/legacy.md",
    name: "legacy.md",
    kind: "markdown",
  });
  const restoredStore = createWindowStore(hydrateLayout(serializeLayout(store.getState())));
  assert.equal(extractPathPayload(restoredStore.getState().windows[id]?.payload), "/media/legacy.md");

  restoredStore.openWindow("media", "Media Viewer", undefined, "/media/new.csv");
  assert.equal(extractPathPayload(restoredStore.getState().windows[id]?.payload), "/media/new.csv");
});
