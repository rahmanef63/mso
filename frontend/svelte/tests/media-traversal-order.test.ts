import { test } from "node:test";
import assert from "node:assert/strict";
import { isPreviewable, readMediaSiblings, stepSibling, siblingIndex } from "../src/lib/media/media-siblings.ts";
import { classifyMediaKind } from "../src/lib/media/media-api.ts";

// Synthetic traversal fixture for the v1/v2 ordering contract:
// - the viewer uses the host listing order, not a re-sort;
// - directories and unsupported files never enter the pager;
// - the wrap-around uses that same filtered order.
const LISTING = {
  path: "/media",
  entries: [
    { name: "archive.zip", kind: "file", size: 10 },
    { name: "one.png", kind: "file", size: 10 },
    { name: "nested", kind: "dir", size: 0 },
    { name: "two.mp3", kind: "file", size: 10 },
    { name: "notes.md", kind: "file", size: 10 },
    { name: "setup.exe", kind: "file", size: 10 },
  ],
};

const UNSUPPORTED_ONLY = {
  path: "/downloads",
  entries: [
    { name: "bundle.tar.gz", kind: "file", size: 10 },
    { name: "installer.exe", kind: "file", size: 10 },
    { name: "nested", kind: "dir", size: 0 },
  ],
};

const fetcher: typeof fetch = async (input) => {
  const url = String(input);
  if (url.includes("/api/v1/fs/list") && url.includes("downloads")) return Response.json(UNSUPPORTED_ONLY);
  if (url.startsWith("/api/v1/fs/list")) return Response.json(LISTING);
  return Response.json({ error: "unexpected endpoint" }, { status: 404 });
};

test("siblings keep host order and exclude dirs and unsupported files", async () => {
  const items = await readMediaSiblings("/media/one.png", new AbortController().signal, fetcher);
  assert.deepEqual(items.map((item) => item.name), ["one.png", "two.mp3", "notes.md"]);
  assert.deepEqual(items.map((item) => item.path), ["/media/one.png", "/media/two.mp3", "/media/notes.md"]);
  assert.equal(siblingIndex(items, "/media/two.mp3", "two.mp3"), 1);
});

test("paging wraps in the filtered order and never lands on unsupported files", async () => {
  const items = await readMediaSiblings("/media/notes.md", new AbortController().signal, fetcher);
  const names: string[] = [];
  let current = items[0]!.path;
  for (let i = 0; i < 4; i += 1) {
    const next = stepSibling(items, current, current.split("/").pop() ?? "", 1);
    assert.ok(next, `step ${i}`);
    current = next.path;
    names.push(next.name);
    assert.equal(isPreviewable(classifyMediaKind(next.name)), true, next.name);
  }
  assert.deepEqual(names, ["two.mp3", "notes.md", "one.png", "two.mp3"]);
});

test("a folder with no previewable file shows no pager at all", async () => {
  const items = await readMediaSiblings("/downloads/bundle.tar.gz", new AbortController().signal, fetcher);
  assert.deepEqual(items, []);
  assert.equal(stepSibling(items, "/downloads/bundle.tar.gz", "bundle.tar.gz", 1), null);
});
