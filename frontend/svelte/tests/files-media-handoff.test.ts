import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { extractPathPayload } from "../src/lib/shell/window-store.ts";
import { canOpenInMediaViewer, mediaKindFor } from "../src/lib/files/files-entry-meta.ts";

const read = (relative: string): string =>
  readFileSync(fileURLToPath(new URL(`../src/lib/${relative}`, import.meta.url)), "utf8");

test("the shell path helper accepts both a path string and the v1 {path} payload", () => {
  assert.equal(extractPathPayload("/media/photo.png"), "/media/photo.png");
  assert.equal(extractPathPayload({ path: "/media/notes.md", name: "notes.md", kind: "markdown" }), "/media/notes.md");
  assert.equal(extractPathPayload("   "), null);
  assert.equal(extractPathPayload({ path: "  " }), null);
  assert.equal(extractPathPayload({ path: 42 }), null);
  assert.equal(extractPathPayload(null), null);
});

test("only kinds the canonical viewer can render get a handoff", () => {
  for (const kind of ["image", "audio", "video", "markdown", "text"] as const) {
    assert.equal(canOpenInMediaViewer(kind, "file.bin"), true, kind);
  }
  assert.equal(canOpenInMediaViewer("binary", "a.zip"), false);
  // CSV maps to "text"; HTML is "code" but the viewer renders its source.
  assert.equal(mediaKindFor("table.csv"), "text");
  assert.equal(canOpenInMediaViewer(mediaKindFor("table.csv"), "table.csv"), true);
  assert.equal(mediaKindFor("page.html"), "code");
  assert.equal(canOpenInMediaViewer(mediaKindFor("page.html"), "page.html"), true);
  assert.equal(canOpenInMediaViewer(mediaKindFor("main.ts"), "main.ts"), false);
});

test("the handoff chain is wired from the shell down to the files preview", () => {
  const lazy = read("shell/LazyWindowBody.svelte");
  assert.match(lazy, /extractPathPayload\(win\.payload\)/, "media window input is normalised, not string-only");
  assert.match(lazy, /onOpenInMediaViewer/);
  const manager = read("files/FilesManager.svelte");
  assert.match(manager, /onOpenViewer=\{\(p\) => onOpenInMediaViewer\?\.\(p\)\}/);
  const pane = read("files/FilesPreviewPane.svelte");
  assert.match(pane, /Open in Media Viewer/);
});
