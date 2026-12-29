import { test } from "node:test";
import assert from "node:assert/strict";
import { createWindowStore, hydrateLayout, serializeLayout, stateToUrl, urlToApp } from "../src/lib/shell/window-store.ts";

const slugs = { jellykit: "jellykit" };

test("Jellykit history restores the existing category or hub and never rewrites another window", () => {
  const store = createWindowStore();
  const open = (value?: unknown) => store.openWindow("jellykit", "Jellykit", undefined, value, { multi: true });
  const hub = open();
  const data = open("data");
  const path = stateToUrl(store.getState(), slugs);
  const text = open("text");
  store.minimizeWindow(data);
  const target = urlToApp(path, slugs)!;
  assert.equal(store.focusApp(target.app, target.path), true);
  assert.equal(store.getState().focused, data);
  assert.equal(store.getState().windows[data].minimized, false);
  assert.equal(store.getState().windows[data].payload, "data");
  assert.equal(store.getState().windows[text].payload, "text");
  assert.equal(store.focusApp("jellykit"), true);
  assert.equal(store.getState().focused, hub);
  assert.equal(store.focusApp("jellykit", "/text"), true);
  assert.equal(store.getState().focused, text);
  store.closeWindow(data);
  const previous = store.getState();
  assert.equal(store.focusApp("jellykit", "/data"), false);
  assert.equal(store.getState(), previous);
  store.closeWindow(hub);
  assert.equal(store.focusApp("jellykit"), false);
});

test("Jellykit chooses the latest matching instance across layout restoration", () => {
  const store = createWindowStore();
  for (const payload of ["/data", { category: "Data" }, "text"]) {
    store.openWindow("jellykit", "Tools", undefined, payload, { multi: true });
  }
  const restored = createWindowStore(hydrateLayout(serializeLayout(store.getState())));
  assert.equal(restored.focusApp("jellykit", "/data"), true);
  assert.equal(restored.getState().focused, store.getState().order[1]);
  assert.equal(stateToUrl(restored.getState(), slugs), "/jellykit/data");
  assert.equal(restored.focusApp("jellykit", "/data/other"), false);
  restored.openWindow("editor", "Editor", undefined, "data", { multi: true });
  assert.equal(restored.focusApp("editor", "/data", true), false);
  assert.equal(restored.focusApp("editor", "Data", true), false);
});
