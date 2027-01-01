import { test } from "node:test";
import assert from "node:assert/strict";
import { createFilesController } from "../src/lib/files/files-controller-impl.ts";
import type { FilesState } from "../src/lib/files/files-controller-types.ts";

// A PDF row in Files must not be fetched as text. The controller used to route every
// non-image/audio/video/binary file through readTextFile, so opening a PDF issued
// /api/v1/fs/read and rendered binary garbage instead of the viewer's frame branch.

const LIST = {
  path: "/home/demo",
  parent: "/home",
  entries: [
    { name: "doc.pdf", kind: "file", size: 80, ext: "pdf", mime: "application/pdf" },
    { name: "notes.md", kind: "file", size: 40, ext: "md", mime: "text/markdown" },
  ],
};

function harness() {
  const calls: string[] = [];
  const states: FilesState[] = [];
  const fetcher: typeof fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url.startsWith("/api/v1/fs/list")) return Response.json(LIST);
    if (url.startsWith("/api/v1/fs/read")) return Response.json("# notes");
    return Response.json({}, { status: 404 });
  };
  const controller = createFilesController((state) => states.push(state), { fetcher, initialPath: "/home/demo" });
  return { controller, calls, states };
}

const last = (states: FilesState[]) => states.at(-1)!;

test("opening a PDF never reads it as text and reaches the media preview", async () => {
  const { controller, calls, states } = harness();
  await controller.openDir("/home/demo");
  await controller.openFile({ name: "doc.pdf", kind: "file", size: 80 });

  assert.equal(calls.some((url) => url.startsWith("/api/v1/fs/read")), false, "PDF must not hit the text reader");
  const state = last(states);
  if (state.kind !== "ready") { assert.fail("controller did not reach a ready state"); return; }
  const preview = state.preview;
  if (preview.kind !== "ready") { assert.fail(`preview was ${preview.kind}`); return; }
  assert.equal(preview.mediaKind, "pdf");
  assert.equal(preview.path, "/home/demo/doc.pdf");
});

test("a Markdown row still reads text", async () => {
  const { controller, calls, states } = harness();
  await controller.openDir("/home/demo");
  await controller.openFile({ name: "notes.md", kind: "file", size: 40 });
  assert.equal(calls.some((url) => url.startsWith("/api/v1/fs/read")), true, "Markdown should still be read as text");
  const state = last(states);
  if (state.kind === "ready" && state.preview.kind === "ready") {
    assert.equal(state.preview.content, "# notes");
  }
});

test("opening a nested file uses its own listed metadata even if a root row has the same name", async () => {
  const { controller, states } = harness();
  await controller.openDir();
  const path = "/home/demo/child/doc.pdf";
  await controller.openFile(path, { name: "doc.pdf", kind: "file", size: 420, ext: "pdf" });
  const child = last(states);
  assert.ok(child.kind === "ready" && child.preview.kind === "ready");
  assert.equal(child.preview.entry?.size, 420);
  await controller.openFile(path);
  const unknown = last(states);
  assert.ok(unknown.kind === "ready" && unknown.preview.kind === "ready");
  assert.equal(unknown.preview.entry, undefined);
});
