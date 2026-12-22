import { test } from "node:test";
import assert from "node:assert/strict";
import { createMultiTabEditor, type MultiTabState } from "../src/lib/editor/editor-tabs.ts";
import { createFilesController, type FilesState } from "../src/lib/files/files-controller.ts";
import { createImageOpener } from "../src/lib/creative/image-editor-open.ts";
import type { EditorDocument } from "../src/lib/creative/image-editor-state.ts";

test("closing an unwritten buffer still requires confirmation after a revert or restore", () => {
  const states: MultiTabState[] = [];
  const editor = createMultiTabEditor((state) => states.push(state));
  const path = "/workspace/new.txt";
  editor.createTab(path);
  editor.updateContent("draft");
  editor.revertTab();
  assert.equal(states.at(-1)?.tabs[0].content, "draft");
  assert.equal(editor.closeTab(path), "needs-confirm");

  const snapshot = editor.snapshot();
  snapshot.tabs[0].dirty = false;
  assert.equal(editor.restoreSnapshot(snapshot), true);
  assert.equal(states.at(-1)?.anyDirty, true);
  assert.equal(editor.closeTab(path), "needs-confirm");
  editor.dispose();
});

test("a pending editor save blocks discard and a newer edit stays dirty after the write", async () => {
  const states: MultiTabState[] = [];
  const request = Promise.withResolvers<Response>();
  const editor = createMultiTabEditor((state) => states.push(state), {
    fetcher: async (input) => String(input).includes("/fs/read") ? Response.json({}, { status: 404 }) : request.promise,
  });
  const path = "/workspace/new.txt";
  editor.createTab(path, "first draft");
  const saving = editor.saveTab();
  assert.equal(editor.closeTab(path, true), "needs-confirm");
  editor.updateContent("second draft");
  request.resolve(Response.json({ ok: true }));
  assert.equal(await saving, true);
  assert.equal(states.at(-1)?.tabs[0].savedContent, "first draft");
  assert.equal(states.at(-1)?.tabs[0].content, "second draft");
  assert.equal(editor.closeTab(path), "needs-confirm");
  editor.dispose();
});

test("a file save completing during directory refresh preserves the new browser selection", async () => {
  const states: FilesState[] = [];
  const listRequested = Promise.withResolvers<void>();
  const refresh = Promise.withResolvers<Response>();
  const path = "/workspace";
  const entries = ["a.txt", "b.txt"].map((name) => ({ name, kind: "file", size: 4 }));
  let listed = false;
  const files = createFilesController((state) => states.push(state), {
    fetcher: async (input) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname.endsWith("/read")) return Response.json(url.searchParams.get("path"));
      if (url.pathname.endsWith("/write")) return Response.json({ ok: true });
      if (!listed) { listed = true; return Response.json({ path, entries }); }
      listRequested.resolve();
      return refresh.promise;
    },
  });
  await files.openDir(path);
  await files.openFile(`${path}/a.txt`);
  const saving = files.saveFile(`${path}/a.txt`, "updated");
  await listRequested.promise;
  await files.openFile(`${path}/b.txt`);
  refresh.resolve(Response.json({ path, entries }));
  assert.equal(await saving, true);
  const state = states.at(-1);
  assert.equal(state?.kind, "ready");
  assert.equal(state.notice, "File saved.");
  assert.equal(state.preview.kind, "ready");
  assert.equal(state.preview.path, `${path}/b.txt`);
  files.dispose();
});

test("image decode preserves newly typed paths and ignores superseded opens", async (t) => {
  const requests: FixtureImage[] = [];
  class FixtureImage {
    onload?: () => void;
    naturalWidth = 100;
    naturalHeight = 80;
    set src(_url: string) { requests.push(this); }
  }
  const prev = Object.getOwnPropertyDescriptor(globalThis, "Image");
  Object.defineProperty(globalThis, "Image", { configurable: true, value: FixtureImage });
  t.after(() => {
    if (prev) Object.defineProperty(globalThis, "Image", prev);
    else Reflect.deleteProperty(globalThis, "Image");
  });

  const session = {
    setNotice: () => {},
    imageMap: new Map<string, HTMLImageElement>(),
    pathInput: "/first.png",
    selectedLayerId: null as string | null,
    cropRect: { x: 0, y: 0, width: 100, height: 80 },
    cropAspect: "free" as const,
  };
  const documents: EditorDocument[] = [];
  const { openPath } = createImageOpener(session, (doc) => documents.push(doc));
  const first = openPath(session.pathInput);
  session.pathInput = "/draft.png";
  requests[0].onload?.();
  await first;
  assert.equal(session.pathInput, "/draft.png");
  assert.equal(documents.length, 1);

  const second = openPath(session.pathInput);
  const third = openPath("/latest.png");
  requests[2].onload?.();
  await third;
  requests[1].onload?.();
  await second;
  assert.equal(session.pathInput, "/latest.png");
  assert.equal(documents.length, 2);
  assert.equal(session.imageMap.size, 2);
});
