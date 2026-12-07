import { test } from "node:test";
import assert from "node:assert/strict";
import { createWindowStore, extractPathPayload } from "../src/lib/shell/window-store.ts";

// The Files -> Viewer route relies on two real window-store behaviours that the
// product code uses: openWindow stores the path payload, and a second open of
// the same app reuses the existing window and replaces its payload. No mock is
// involved here; this is the shipping store.

test("opening the media window stores the path and reuses one window", () => {
  const store = createWindowStore();
  const id = store.openWindow("media", "Media Viewer", undefined, "/media/table.csv");
  const opened = store.getState();
  assert.equal(opened.windows[id]?.app, "media");
  assert.equal(extractPathPayload(opened.windows[id]?.payload), "/media/table.csv");
  assert.equal(opened.focused, id);

  const again = store.openWindow("media", "Media Viewer", undefined, "/media/notes.md");
  const next = store.getState();
  assert.equal(again, id, "a second handoff must reuse the viewer window");
  assert.equal(extractPathPayload(next.windows[id]?.payload), "/media/notes.md");
  assert.equal(next.order.length, 1);
});

test("the legacy {path,name,kind} payload normalises to the same path", () => {
  const store = createWindowStore();
  const id = store.openWindow("media", "Media Viewer", undefined, {
    path: "/media/page.html",
    name: "page.html",
    kind: "html",
  });
  assert.equal(extractPathPayload(store.getState().windows[id]?.payload), "/media/page.html");
});

test("an invalid media payload carries no path instead of a guess", () => {
  const store = createWindowStore();
  const id = store.openWindow("media", "Media Viewer", undefined, { name: "page.html" });
  assert.equal(extractPathPayload(store.getState().windows[id]?.payload), null);
});
