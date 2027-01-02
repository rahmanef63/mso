#!/usr/bin/env node
// Synthetic HTTP contracts only. The offline example receives a directory descriptor.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, closeSync, constants, existsSync, mkdirSync, openSync, renameSync,
  symlinkSync, truncateSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { shadowHome, signed } from "./lib/rust-port-home.mjs";
import { snapshot } from "./lib/rust-port-read-check.mjs";
import { send } from "./lib/rust-port-shadow.mjs";

const probe = fileURLToPath(new URL("../rust-shell/target/debug/examples/backup_cursor", import.meta.url));
const f = shadowHome({ BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" });
const projects = join(f.home, "sandbox"), project = join(projects, "project"), alias = join(f.home, "profiles");
const audit = join(f.home, "audit"), memory = join(f.home, ".mso/agent-memory");
const settings = { OS_FS_READ_ROOTS: projects, OS_AGENT_PROFILES_DIR: alias, OS_AUDIT_LOG: audit };
const root = join(f.home, ".mso/backups/memory"), path = "/api/v1/sys/memory-backup";
const managed = "/api/v1/managed-apps/hermes/backups";
const owner = signed(1), history = "?view=history", failed = { error: "Operation failed" };
const sha = value => createHash("sha256").update(value).digest("hex");
const counts = { memory: 0, pages: 0, holds: 0, managed: 0, unported: 0 };
function cursor(offset, revision) {
  const fd = openSync(root, constants.O_DIRECTORY | constants.O_NOFOLLOW | constants.O_RDONLY);
  try {
    return execFileSync(probe, [String(offset), revision], { env: {}, cwd: f.home,
      stdio: [fd, "pipe", "pipe"], encoding: "utf8" }).trim();
  } finally { closeSync(fd); }
}

try {
  mkdirSync(join(project, ".agent"), { recursive: true });
  writeFileSync(join(project, ".agent/note.md"), "demo");
  symlinkSync(project, alias);
  const bun = await f.start(true, settings);
  async function check(query, status, expected, headers = owner, method = "GET", server = bun) {
    const app = query.startsWith("/api/");
    const before = snapshot(f.home);
    const r = await send(server.port, app ? query : path + query, { headers, method });
    assert.equal(r.status, status, query);
    assert.equal(r.headers["cache-control"], app || status === 405 ? undefined : "private, no-store");
    assert.equal(r.headers["content-type"], "application/json");
    assert.equal(r.headers["x-content-type-options"], "nosniff");
    assert.equal(r.headers.allow, status === 405 ? "GET, HEAD, POST" : undefined);
    assert.equal(r.headers["set-cookie"], undefined);
    assert.equal(r.headers["x-mso-native-handler"], undefined);
    if (method === "HEAD") assert.equal(r.body, "");
    const body = r.body ? JSON.parse(r.body) : null;
    if (expected !== undefined) assert.deepEqual(body, expected);
    assert.doesNotMatch(r.body, /PRIVATE_FIXTURE|restore-check-|verification-|manifest\.json/);
    assert.deepEqual(snapshot(f.home), before);
    assert.equal(existsSync(audit), false);
    counts[app ? "managed" : "memory"]++;
    return body;
  }

  for (const headers of [{}, signed(2), signed(3), signed(4)]) {
    await check("", 403, { error: "owner_required" }, headers);
    await check(history + "&offset=bad", 403, { error: "owner_required" }, headers);
  }
  await check("/", 403, null, {}, "HEAD");
  await check("", 405, { error: "Method Not Allowed" }, owner, "OPTIONS");
  // Two listeners see the same directories. Only one cached the previous alias.
  const warm = await check("", 200);
  assert.equal(warm.sourceCount, 7);
  assert.equal(warm.directory, root);
  assert.equal(warm.offsite, false);
  assert.equal(warm.sourceDiscoveryTruncated, false);
  assert.deepEqual(warm.limits, { files: 10000, entries: 40000, bytes: 1073741824, fileBytes: 33554432, ms: 45000 });
  unlinkSync(alias);
  const start = performance.now();
  const fresh = await f.start(true, settings);
  const cold = await check("", 200, undefined, owner, "GET", fresh);
  assert.deepEqual(cold, { ...warm, sourceCount: 9, scan: { ...warm.scan, files: warm.scan.files + 1,
    bytes: warm.scan.bytes + 4, missing: warm.scan.missing + 1 } });
  await check("", 200, warm);
  await f.stop(fresh.child);
  await delay(Math.max(0, 5100 - (performance.now() - start)));
  await check("/?offset=bad&source=ignored", 200, cold);
  mkdirSync(memory);
  writeFileSync(join(memory, "note.md"), "abc");
  writeFileSync(join(memory, "config.json"), "PRIVATE_FIXTURE");
  symlinkSync("note.md", join(memory, "alias"));
  await check("", 200, { ...cold, scan: { ...cold.scan, files: cold.scan.files + 1, bytes: cold.scan.bytes + 3,
    rejected: cold.scan.rejected + 1, excluded: cold.scan.excluded + 1, missing: cold.scan.missing - 1 } });
  truncateSync(join(memory, "note.md"), cold.limits.fileBytes + 1);
  assert.equal((await check("", 200)).scan.truncated, true);

  const empty = { items: [], nextOffset: null, revision: "", order: "directory", scannedEntries: 0 };
  await check(history, 200, empty);
  await check(history + "&offset=00000&revision=bad", 200, empty);
  await check(history + "&offset=1&revision=" + "a".repeat(64), 404, { error: "Not found" });
  for (const view of ["", "preview"]) await check("?view=" + view, 400, { error: "unknown_view" });
  for (const value of ["", "-1", "1.5", "100000"]) {
    await check(history + "&offset=" + value, 400, { error: "invalid_history_offset" });
  }
  for (const value of ["1", "32769", "99999"]) await check(history + "&offset=" + value, 500, failed);
  assert.equal(existsSync(root), false);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  async function page(offset = 0, revision = "ignored", hold = false) {
    const body = await check(history + "&offset=" + offset + "&revision=" + revision, hold ? 500 : 200, hold ? failed : undefined);
    const before = snapshot(f.home);
    const result = cursor(offset, revision);
    assert.deepEqual(snapshot(f.home), before);
    if (hold) {
      assert.equal(result, "hold");
      counts.holds++;
    } else {
      assert.match(body.revision, /^[0-9a-f]{64}$/);
      assert.equal(body.order, "directory");
      assert.equal(result, sha(JSON.stringify([body.items.map(item => item.id), body.nextOffset, body.revision, body.scannedEntries])));
      counts.pages++;
    }
    return body;
  }
  const initial = await page();
  for (let i = 0; i < 201; i++) writeFileSync(join(root, "other-" + i), "");
  const skipped = await page();
  assert.deepEqual(skipped, { ...empty, revision: skipped.revision, nextOffset: 200, scannedEntries: 200 });
  assert.deepEqual(await page(200, skipped.revision), { ...empty, revision: skipped.revision, scannedEntries: 1 });
  await page(1, initial.revision, true);
  await page(202, skipped.revision, true);
  await page(1, "bad", true);
  renameSync(root, root + "-skipped");
  mkdirSync(root, { mode: 0o700 });
  const id = i => "abcd0000-0000-0000-0000-" + String(i).padStart(12, "0");
  const createdAt = "2027-01-01T00:00:00.000Z";
  const scan = { files: 1, bytes: 3, missing: 0, rejected: 0, excluded: 0, truncated: false };
  const row = { name: "memory/PRIVATE_FIXTURE", bytes: 3, compressedBytes: 23, sha256: "a".repeat(64), compressedSha256: "b".repeat(64) };
  const directory = join(root, id(1));
  mkdirSync(directory);
  const manifest = JSON.stringify({ version: 1, id: id(1), createdAt, sourceDiscoveryTruncated: true, scan, entries: [row] });
  const manifestSha256 = sha(manifest);
  writeFileSync(join(directory, "manifest.json"), manifest, { mode: 0o600 });
  const receipt = join(directory, "verification-" + manifestSha256 + ".json");
  const item = { id: id(1), status: "readable", integrity: "not-recorded", snapshot: {
    id: id(1), createdAt, directory, manifestSha256, scan, compressedBytes: 23, sourceDiscoveryTruncated: true,
    state: "partial", consistency: "per-file-verified-not-point-in-time", offsite: false } };
  const first = await page();
  assert.deepEqual(first.items, [item]);
  writeFileSync(receipt, "{}", { mode: 0o600 });
  assert.deepEqual((await page()).items, [{ ...item, integrity: "receipt-invalid" }]);
  writeFileSync(receipt, JSON.stringify({ version: 1, verifiedAt: createdAt, manifestSha256, result: { id: id(1),
    integrity: true, sourceWritesPerformed: 0, complete: false, restoredFiles: 1, restoreDirectory: join(directory, "restore-check-" + id(2)) } }));
  const verified = await page();
  assert.equal(verified.revision, first.revision);
  assert.deepEqual(verified.items, [{ ...item, integrity: "verified-at-recorded-time", verifiedAt: createdAt }]);
  symlinkSync(directory, join(root, id(2)));
  mkdirSync(join(root, id(3)));
  writeFileSync(join(root, id(3), "manifest.json"), "{bad");
  for (let i = 4; i <= 12; i++) writeFileSync(join(root, id(i)), "");
  const full = await page();
  assert.equal(full.nextOffset, 12);
  assert.equal(full.items.filter(x => x.status === "unreadable" && x.error === "snapshot-unreadable").length, 11);
  assert.deepEqual(await page(12, full.revision), { ...empty, revision: full.revision });
  await check(history, 200, null, owner, "HEAD");
  chmodSync(root, 0o722);
  await page(0, "ignored", true);
  chmodSync(root, 0o700);

  // Adjacent backup listing. An owner-controlled alias stays inside the
  // disposable fixture but resolves outside this application's directory.
  const operator = signed(2), stamp = "2027-01-01T00-00-00-000Z";
  await check(managed, 401, { error: "unauthorized" }, signed(3));
  await check(managed.replace("hermes", "unknown"), 404, { error: "unknown managed application" }, operator);
  await check(managed, 200, { backups: [] }, operator);
  const folder = join(f.home, ".mso/backups/hermes", stamp);
  mkdirSync(folder, { recursive: true });
  const fallback = { id: stamp, applicationId: "hermes", createdAt, source: "", reason: "unknown",
    files: null, bytes: null, skipped: { symlinks: 0, dirs: 0, dirNames: [] } };
  await check(managed, 200, { backups: [fallback] });
  const target = join(f.home, "other.json");
  writeFileSync(target, JSON.stringify({ applicationId: "n8n", files: 2, extra: "PRIVATE_FIXTURE" }));
  symlinkSync(target, join(folder, "manifest.json"));
  await check(managed + "/?view=history", 200, { backups: [{ ...fallback, applicationId: "n8n", files: 2 }] }, operator);
  await f.stop(bun.child);
  const before = snapshot(f.home);
  const rust = await f.start(false, { ...settings, MSO_BUN_ORIGIN: "http://127.0.0.1:" + bun.port });
  for (const endpoint of [path, path + history, managed]) {
    for (const method of ["GET", "HEAD"]) {
      const r = await send(rust.port, endpoint, { method, headers: owner });
      assert.equal(r.status, 404);
      assert.equal(r.headers["x-mso-native-handler"], undefined);
      if (method === "GET") assert.equal(JSON.parse(r.body).error, "not_ported");
      counts.unported++;
    }
  }
  await f.stop(rust.child);
  assert.deepEqual(snapshot(f.home), before);
  console.log("Bun backup reads and offline cursor only", counts, { warm: warm.sourceCount, fresh: cold.sourceCount, audit: 0 });
} finally { await f.close(); }
