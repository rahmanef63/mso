// Synthetic ArtCraft fixture tree for the differential comparisons.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { session } from "./rust-port-shadow.mjs";
import { signed } from "./rust-port-home.mjs";
import { ARTIFACT } from "./rust-port-artcraft-harness.mjs";

export function ensureDirs(f) {
  for (const name of ["", "downloads", "apps", "state", "queue", "cache", "staging", "revisions"]) {
    mkdirSync(name ? join(f.artcraft, name) : f.artcraft, { recursive: true, mode: 0o700 });
  }
  chmodSync(f.artcraft, 0o700);
}
export const hash = s => createHash("sha256").update(s).digest("hex").slice(0, 24);
export const scopeDir = (f, tenant, project, key) =>
  join(f.artcraft, "cache", hash(tenant), hash(project), key);
export const KEY = "a".repeat(32);
export const KEY_SYMLINK = "b".repeat(32);
export const KEY_PREVIEW_LINK = "c".repeat(32);
export const KEY_BAD_PREVIEW = "d".repeat(32);
export const KEY_MISMATCH = "e".repeat(32);
export const KEY_DIRECTORY = "f".repeat(32);
export const KEY_TENANT = "1".repeat(32);
export const KEY_MIME = "2".repeat(32);

export function previewPayload(key, artifacts, extra = {}) {
  return {
    cacheKey: key, cached: false, tenantId: "default-tenant", projectId: "default-project",
    sourcePath: "/tmp/source.svg", sourceName: "source.svg", sourceSha256: "f".repeat(64),
    sourceSizeBytes: 12, kind: "svg", engine: "pure-code", appId: null,
    toolVersion: "pure-code-2", status: "ready", reason: "local-policy",
    artifacts, revisions: [], createdAt: "2027-01-01T00:00:00.000Z", ...extra,
  };
}
export const artifact = (fileName, mimeType = "image/svg+xml") => ({
  fileName, mimeType, sizeBytes: 1, sha256: "a".repeat(64), kind: "svg",
});

export function setupMain(f) {
  ensureDirs(f);
  writeFileSync(join(f.artcraft, "state/install-state.json"), JSON.stringify({
    schemaVersion: 1, manifestVersion: "state-version", platform: "linux-x86_64",
    updatedAt: "2027-01-01T00:00:00.000Z",
    apps: {
      photocraft: {
        appId: "photocraft", version: "v0.24.6", stage: "verified",
        archiveSha256: "c".repeat(64), binaryRelPath: "bin/photocraft-cli",
        licenseFiles: ["LICENSE"], assetFiles: [], installedAt: "2027-01-01T00:00:00.000Z",
        unknown: { z: 1, a: [true, null, "caf\u00e9\n"] },
      },
      vectorcraft: null, figcraft: false, wordcraft: [1, 2], deckcraft: "text", pdfcraft: 0,
    },
  }));
  const jobs = {
    a: {
      id: "a", status: "completed", engine: "pure-code", appId: null,
      toolVersion: "pure-code-1", action: "inspect", tenantId: "t1", projectId: "p1",
      actor: "fixture", progress: 100, progressMessage: "Completed", reason: "r",
      createdAt: "2026-01-01T00:00:00.000Z", extra: { z: 1, a: [true, null] },
    },
    ac_1: {
      id: "ac_1", status: "running", engine: "artcraft", appId: "photocraft",
      toolVersion: "v0.24.6", action: "preview", tenantId: "t2", projectId: "p1",
      actor: "fixture", progress: 1, progressMessage: "Running", reason: "r",
      createdAt: "2026-01-03T00:00:00.000Z", pid: 123,
    },
    ac_2: {
      id: "ac_2", status: "queued", engine: "pure-code", appId: null,
      toolVersion: "pure-code-1", action: "inspect", tenantId: "t1", projectId: "p2",
      actor: "fixture", progress: 0, progressMessage: "Queued", reason: "r",
      createdAt: "2026-01-02T00:00:00.000Z",
    },
    b: {
      id: "b", status: "failed", engine: "pure-code", appId: null,
      toolVersion: "pure-code-1", action: "inspect", tenantId: "t1", projectId: "p1",
      actor: "fixture", progress: 0, progressMessage: "Failed", reason: "r",
      createdAt: "2026-01-01T00:00:00.000Z", errorCode: "NON_ZERO_EXIT",
    },
  };
  writeFileSync(join(f.artcraft, "state/jobs.json"), JSON.stringify({
    schemaVersion: 1, updatedAt: "2027-01-01T00:00:00.000Z", jobs,
  }));
  const dir = scopeDir(f, "default-tenant", "default-project", KEY);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const files = {
    "out.svg": "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>",
    "page.html": "<!doctype html><p>ok</p>",
    "note.txt": "plain text\n",
    "image.png": Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]),
    "data.bin": Buffer.from([1, 2, 3, 4]),
    "upper.svg": "<svg/>",
  };
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(dir, name), content, { mode: 0o600 });
    chmodSync(join(dir, name), 0o600);
  }
  writeFileSync(join(dir, "preview.json"), JSON.stringify(previewPayload(KEY, [
    artifact("out.svg"), artifact("page.html", "text/html; charset=utf-8"),
    artifact("note.txt", "text/plain; charset=utf-8"),
    artifact("image.png", "image/png"), artifact("data.bin", "application/octet-stream"),
    artifact("upper.svg", "image/SVG+xml"), artifact("undeclared.txt", "text/plain"),
    artifact("missing.txt", "text/plain"), artifact(".", "text/plain"),
    artifact("dir", "text/plain"),
  ])));
  mkdirSync(join(dir, "dir"), { mode: 0o700 });
  writeFileSync(join(dir, "not-declared.txt"), "no", { mode: 0o600 });
  chmodSync(join(dir, "not-declared.txt"), 0o600);

  const linkDir = scopeDir(f, "default-tenant", "default-project", KEY_SYMLINK);
  mkdirSync(linkDir, { recursive: true, mode: 0o700 });
  writeFileSync(join(linkDir, "real.svg"), "<svg/>");
  symlinkSync(join(linkDir, "real.svg"), join(linkDir, "out.svg"));
  writeFileSync(join(linkDir, "preview.json"), JSON.stringify(previewPayload(KEY_SYMLINK, [
    artifact("out.svg"),
  ])));

  const previewLink = scopeDir(f, "default-tenant", "default-project", KEY_PREVIEW_LINK);
  mkdirSync(previewLink, { recursive: true, mode: 0o700 });
  writeFileSync(join(previewLink, "out.svg"), "<svg/>");
  writeFileSync(join(f.scratch, "outside-preview.json"),
    JSON.stringify(previewPayload(KEY_PREVIEW_LINK, [artifact("out.svg")])));
  symlinkSync(join(f.scratch, "outside-preview.json"), join(previewLink, "preview.json"));

  const badPreview = scopeDir(f, "default-tenant", "default-project", KEY_BAD_PREVIEW);
  mkdirSync(badPreview, { recursive: true, mode: 0o700 });
  writeFileSync(join(badPreview, "preview.json"), "{");

  const mismatch = scopeDir(f, "default-tenant", "default-project", KEY_MISMATCH);
  mkdirSync(mismatch, { recursive: true, mode: 0o700 });
  writeFileSync(join(mismatch, "out.svg"), "<svg/>");
  writeFileSync(join(mismatch, "preview.json"),
    JSON.stringify(previewPayload("0".repeat(32), [artifact("out.svg")])));

  const directory = scopeDir(f, "default-tenant", "default-project", KEY_DIRECTORY);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  mkdirSync(join(directory, "dir"), { mode: 0o700 });
  writeFileSync(join(directory, "preview.json"), JSON.stringify(previewPayload(KEY_DIRECTORY, [
    { fileName: "dir", mimeType: "text/plain" },
    { fileName: "missing", mimeType: 7 },
  ])));

  const tenantDir = scopeDir(f, "other-tenant", "default-project", KEY_TENANT);
  mkdirSync(tenantDir, { recursive: true, mode: 0o700 });
  writeFileSync(join(tenantDir, "out.svg"), "<svg/>");
  writeFileSync(join(tenantDir, "preview.json"),
    JSON.stringify(previewPayload(KEY_TENANT, [artifact("out.svg")], { tenantId: "other-tenant" })));

  const mimeDir = scopeDir(f, "default-tenant", "default-project", KEY_MIME);
  mkdirSync(mimeDir, { recursive: true, mode: 0o700 });
  writeFileSync(join(mimeDir, "out.svg"), "<svg/>");
  writeFileSync(join(mimeDir, "preview.json"), JSON.stringify(previewPayload(KEY_MIME, [
    { fileName: "out.svg" },
  ])));
}

export const viewer = signed(3), operator = signed(2), owner = signed(1), revoked = signed(4);
export const expired = { Cookie: "session=" + session({ expires_at: 1 }) };
export const artifactUrl = (key = KEY, file = "out.svg", extra = "") =>
  `${ARTIFACT}?key=${encodeURIComponent(key)}&file=${encodeURIComponent(file)}${extra}`;
