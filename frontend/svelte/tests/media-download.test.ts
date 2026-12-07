import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { classifyMediaKind, mediaDownloadHref, resolveRawMediaUrl } from "../src/lib/media/media-api.ts";

const read = (relative: string): string =>
  readFileSync(fileURLToPath(new URL(`../src/lib/${relative}`, import.meta.url)), "utf8");

test("every rendered kind keeps the v1 download action", () => {
  // v1's viewer header offered Download for any opened file, not only for the
  // formats the preview cannot render.
  for (const path of ["/m/a.png", "/m/a.pdf", "/m/notes.md", "/m/t.csv", "/m/v.mp4", "/m/notes.txt"]) {
    assert.notEqual(classifyMediaKind(path), "unsupported", path);
    assert.equal(mediaDownloadHref(path), resolveRawMediaUrl(path), path);
  }
  assert.equal(mediaDownloadHref(""), null);
  assert.equal(mediaDownloadHref("   "), null);
});

test("the viewer header renders that download link", () => {
  const app = read("media/MediaViewerApp.svelte");
  assert.match(app, /mediaDownloadHref\(activePath\)/);
  assert.match(app, /<MediaToolbar[\s\S]*\{downloadHref\}/);
  const toolbar = read("media/MediaToolbar.svelte");
  assert.match(toolbar, /href=\{downloadHref\} download>Download<\/a>/);
});
