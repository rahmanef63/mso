import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createWindowStore,
  extractPathPayload,
  hydrateLayout,
  serializeLayout,
  stateToUrl,
  urlToApp,
} from "../src/lib/shell/window-store.ts";

const SLUGS = { media: "media", files: "files", editor: "editor" };

function openMedia(path: string) {
  const store = createWindowStore();
  const id = store.openWindow("media", "Media Viewer", undefined, path);
  return { store, id };
}

test("a media payload survives serialize -> hydrate into a fresh store", () => {
  const source = openMedia("/media/notes.md");
  const serialized = serializeLayout(source.store.getState());
  const restored = createWindowStore(hydrateLayout(serialized));
  const state = restored.getState();
  const win = state.windows[source.id];
  assert.equal(win?.app, "media");
  assert.equal(extractPathPayload(win?.payload), "/media/notes.md");
  assert.equal(state.focused, win?.id);
});

test("a legacy object payload also survives hydration and normalises to its path", () => {
  const store = createWindowStore();
  const id = store.openWindow("media", "Media Viewer", undefined, {
    path: "/media/page.html",
    name: "page.html",
    kind: "html",
  });
  const restored = createWindowStore(hydrateLayout(serializeLayout(store.getState())));
  assert.equal(extractPathPayload(restored.getState().windows[id]?.payload), "/media/page.html");
});

test("the focused media path survives the URL roundtrip, including spaces", () => {
  const { store } = openMedia("/media/my photo.png");
  const url = stateToUrl(store.getState(), SLUGS);
  assert.equal(url, "/media/media/my%20photo.png");
  assert.deepEqual(urlToApp(url, SLUGS), { app: "media", path: "/media/my photo.png" });
});

test("a home-relative media path survives the URL roundtrip", () => {
  const { store } = openMedia("~/pictures/a.png");
  const url = stateToUrl(store.getState(), SLUGS);
  assert.equal(urlToApp(url, SLUGS)?.path, "~/pictures/a.png");
});
