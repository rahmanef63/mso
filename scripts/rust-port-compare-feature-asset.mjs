#!/usr/bin/env node
// Synthetic bytes only. No real package files or browser execution.
import { createHash } from "node:crypto";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { signed } from "./lib/rust-port-home.mjs";
import { checkReads } from "./lib/rust-port-read-check.mjs";

const owner = signed(1), operator = signed(2), viewer = signed(3);
const get = (id, file = "main.txt") => "/api/v1/features/" + id + "/asset/" + file;
const digest = bytes => "sha256-" + createHash("sha256").update(bytes).digest("hex");
const sample = Buffer.from([0, 1, 127, 128, 255, 10]);
const ok = digest(sample), bad = digest("other");
const path = get("basic");
await checkReads("feature_asset", {}, home => {
  const root = join(home, ".mso/features");
  function install(id, fields = {}, file = sample) {
    const dir = join(root, id);
    mkdirSync(join(dir, "dist"), { recursive: true });
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({ id, title: "Fixture", schemaVersion: 1,
      version: "1.2.3-rc.1", entry: "main.txt", integrity: ok, minRole: "viewer", ...fields }));
    if (file) writeFileSync(join(dir, "dist/main.txt"), file);
    return join(dir, "dist");
  }
  const other = "nested/more data.BIN";
  const dist = install("basic", { files: { "main.txt": ok, [other]: ok, "changed.txt": bad } });
  mkdirSync(join(dist, "nested"));
  for (const name of [other, "changed.txt", "unlisted"]) writeFileSync(join(dist, name), sample);
  symlinkSync("main.txt", join(dist, "linked"));
  writeFileSync(join(dist, "huge"), Buffer.alloc(5 * 1024 * 1024 + 1));
  writeFileSync(join(install("legacy"), "other"), sample);
  install("operator", { minRole: "operator" });
  install("owner", { minRole: "owner" });
  install("mismatch", { id: "elsewhere" });
  install("absent", {}, null);
  install("invalid", { minRole: "invalid" });
  install("badhash", { integrity: bad });
  install("badmap", { files: { "main.txt": bad } });
  writeFileSync(join(install("broken"), "../manifest.json"), "{");
  const cases = [
    [path, {}, 401], [path, signed(4), 401], [path, viewer, 200], [path + "?x=abc", owner, 200],
    [path, viewer, 200, "HEAD"], [path, {}, 401, "HEAD"],
    [get("operator"), viewer, 403, "GET", "role_forbidden"], [get("operator"), operator, 200],
    [get("owner"), operator, 403], [get("owner"), owner, 200],
    [get("missing"), owner, 404, "GET", "feature_not_found"],
    [get("mismatch"), owner, 404], [get("absent"), owner, 404], [get("invalid"), owner, 400],
    [get("badmap"), owner, 400], [get("broken"), owner, 400, "GET", "feature_asset_failed"],
    [get("legacy"), owner, 200], [get("legacy", "other"), owner, 500, "GET", "asset_integrity_unverified"],
    [get("badhash"), owner, 500, "GET", "entry_integrity_mismatch"],
    [get("basic", "changed.txt"), owner, 500, "GET", "asset_integrity_mismatch"],
    [get("basic", "unlisted"), viewer, 403, "GET", "asset_not_in_manifest"],
    [get("basic", "linked"), viewer, 403, "GET", "asset_path_outside_package"],
    [get("basic", "huge"), viewer, 413, "GET", "asset_unreadable"],
    [get("basic", "missing"), viewer, 404, "GET", "asset_not_found"],
    [get("basic", "nested/more%20data.BIN"), viewer, 200],
    [get("basic", "nested%2Fmore%20data.BIN"), owner, 200],
    [get("bad!"), owner, 400, "GET", "invalid_feature_id"],
    [get("basic", "x%5cy"), viewer, 400, "GET", "invalid_asset_path"],
    [path + "/", owner, 400], [get("basic", "bad%zz"), {}, 400, "GET", "malformed_path"],
    [path, { "Sec-Fetch-Site": "same-origin" }, 405, "POST"],
    [path, { "Sec-Fetch-Site": "cross-site" }, 403, "POST"],
  ];
  return { cases, fallback: 2, unported: [["/api/v1/features/basic/asset/", "GET"], ["/api/v1/features/basic/raw/main.txt", "GET"]] };
});
await checkReads("feature_asset", { NEXT_PUBLIC_OS_DEMO: "1" }, () => ({
  cases: [[path, {}, 404, "GET", "feature_not_found"], [path, owner, 404, "HEAD"]],
}));
await checkReads("feature_asset", {}, () => ({
  cases: [[path, owner, 404, "GET", "feature_not_found"]],
}));
