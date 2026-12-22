import { test } from "node:test";
import assert from "node:assert/strict";
import {
  classifyMediaKind, isTextualKind, mediaExtensions,
} from "../src/lib/media/media-api.ts";
import { isPreviewable } from "../src/lib/media/media-siblings.ts";

/**
 * Parity guard for the viewer's format table. Every extension here is one the
 * server actually serves with a real MIME type (`lib/host/fs.ts` MIME map), so a
 * classification of "unsupported" would refuse a file the host can deliver.
 * The list is deliberately explicit rather than derived: deriving it from the
 * server table would let both sides drift together unnoticed.
 */
const SERVER_SERVED = [
  "png", "jpg", "jpeg", "jfif", "gif", "webp", "svg", "avif", "bmp", "ico", "tif", "tiff", "heic", "heif",
  "mp4", "m4v", "webm", "mov", "mkv", "avi", "ogv", "mpg", "mpeg", "3gp", "wmv",
  "mp3", "wav", "m4a", "flac", "aiff", "aif", "ogg", "oga", "opus", "aac", "wma",
  "pdf",
];

test("every server-served extension classifies as renderable", () => {
  for (const ext of SERVER_SERVED) {
    const kind = classifyMediaKind(`/home/me/file.${ext}`);
    assert.notEqual(kind, "unsupported", `.${ext} is served by the host but classified unsupported`);
  }
});

test("the 15 extensions the viewer used to reject now classify", () => {
  const regressions: Record<string, string> = {
    jfif: "image", tif: "image", tiff: "image", heic: "image", heif: "image",
    avi: "video", wmv: "video", mpg: "video", mpeg: "video", "3gp": "video",
    aiff: "audio", aif: "audio", oga: "audio", wma: "audio", pdf: "pdf",
  };
  for (const [ext, kind] of Object.entries(regressions)) {
    assert.equal(classifyMediaKind(`a.${ext}`), kind, `.${ext}`);
  }
});

test("pdf is its own kind, not a text or unsupported fallback", () => {
  assert.equal(classifyMediaKind("report.PDF"), "pdf");
  assert.equal(classifyMediaKind("report.pdf?download=1"), "pdf");
  assert.equal(classifyMediaKind("report.pdf#page=2"), "pdf");
});

test("markdown, csv and html are textual kinds", () => {
  assert.equal(classifyMediaKind("notes.md"), "markdown");
  assert.equal(classifyMediaKind("notes.markdown"), "markdown");
  assert.equal(classifyMediaKind("data.csv"), "csv");
  assert.equal(classifyMediaKind("data.tsv"), "csv");
  assert.equal(classifyMediaKind("page.html"), "html");
  assert.equal(classifyMediaKind("page.xhtml"), "html");
  for (const kind of ["markdown", "csv", "html", "text"] as const) {
    assert.equal(isTextualKind(kind), true, kind);
  }
  assert.equal(isTextualKind("pdf"), false);
  assert.equal(isTextualKind("image"), false);
});

test("extension-less developer files open as text, other bare names do not", () => {
  assert.equal(classifyMediaKind("Makefile"), "text");
  assert.equal(classifyMediaKind("/repo/Dockerfile"), "text");
  assert.equal(classifyMediaKind("LICENSE"), "text");
  assert.equal(classifyMediaKind("README"), "text");
  assert.equal(classifyMediaKind("mysteryblob"), "unsupported");
});

test("archives and office documents stay unsupported and offer the download card", () => {
  for (const ext of ["zip", "docx", "xlsx", "psd", "ttf", "iso", "exe"]) {
    assert.equal(classifyMediaKind(`a.${ext}`), "unsupported", `.${ext}`);
  }
  assert.equal(isPreviewable("unsupported"), false);
});

test("previewable covers everything the stage can show, so paging never strands a file", () => {
  for (const kind of ["image", "audio", "video", "pdf", "markdown", "csv", "html", "text"] as const) {
    assert.equal(isPreviewable(kind), true, kind);
  }
  assert.equal(isPreviewable("unsupported"), false);
});

test("the table exposes its own extensions without duplicates", () => {
  const seen = new Map<string, string>();
  const kinds = ["image", "video", "audio", "pdf", "markdown", "csv", "html", "text"] as const;
  for (const kind of kinds) {
    const exts = mediaExtensions(kind);
    assert.ok(exts.length > 0, `${kind} has no extensions`);
    for (const ext of exts) {
      const owner = seen.get(ext);
      assert.equal(owner, undefined, `.${ext} appears in both ${owner} and ${kind}`);
      seen.set(ext, kind);
    }
  }
  assert.ok(seen.has("heic"));
  assert.ok(seen.size >= 90, `expected at least 90 extensions, got ${seen.size}`);
});

test("empty and dot-only names never throw", () => {
  assert.equal(classifyMediaKind(""), "unsupported");
  assert.equal(classifyMediaKind("   "), "unsupported");
  assert.equal(classifyMediaKind("."), "unsupported");
  assert.equal(classifyMediaKind("trailing."), "unsupported");
});

test("host file names that contain # or ? keep their real type", () => {
  assert.equal(classifyMediaKind("/home/me/photo #1.jpg"), "image");
  assert.equal(classifyMediaKind("~/what?.mp4"), "video");
  assert.equal(classifyMediaKind("/home/me/#drafts/notes.md"), "markdown");
});
