#!/usr/bin/env node
// Capture the real owner-read and error/audit contracts. Neither path is ported.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, closeSync, constants, existsSync, fstatSync, linkSync, mkdirSync,
  openSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { shadowHome, signed } from "./lib/rust-port-home.mjs";
import { snapshot } from "./lib/rust-port-read-check.mjs";
import { send } from "./lib/rust-port-shadow.mjs";

const probe = fileURLToPath(new URL("../rust-shell/target/debug/examples/owner_memory", import.meta.url));
const f = shadowHome({ BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" });
const dir = join(f.home, ".mso"), file = join(dir, "memory.json"), threads = join(dir, "threads");
const log = join(f.home, "events"), owner = signed(1);
const memory = "/api/memory", chat = "/api/threads";
const counts = { memory: 0, threads: 0, digest: 0, held: 0, audit: 0, unported: 0 };
const audit = () => {
  let fd;
  try {
    fd = openSync(log, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (err) {
    if (err.code === "ENOENT") return [];
    throw err;
  }
  try {
    const info = fstatSync(fd);
    assert.ok(info.isFile());
    return readFileSync(fd, "utf8").trim().split("\n").map(s => JSON.parse(s));
  } finally { closeSync(fd); }
};
const state = () => snapshot(f.home).filter(([path]) => path !== "events");
const err = error => ({ error });
const bad = err("Internal Server Error");
const missing = err("not_found");
const empty = { memories: [] };

function projection() {
  const fd = openSync(dir, constants.O_DIRECTORY | constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    return execFileSync(probe, [], { cwd: f.home, env: {}, stdio: [fd, "pipe", "pipe"], encoding: "utf8" }).trim();
  } finally { closeSync(fd); }
}

try {
  const bun = await f.start(true, { OS_AUDIT_LOG: log });
  async function check(path, status, body, { headers = owner, method = "GET", detail, hold, compare } = {}) {
    const before = state(), previous = audit();
    const r = await send(bun.port, path, { headers, method });
    assert.equal(r.status, status, path);
    assert.equal(r.body, method === "HEAD" ? "" : JSON.stringify(body), path);
    assert.equal(r.headers["content-type"], "application/json");
    assert.equal(r.headers["x-content-type-options"], "nosniff");
    for (const k of ["cache-control", "allow", "set-cookie", "x-mso-native-handler"]) assert.equal(r.headers[k], undefined);
    const next = audit();
    if (detail) {
      const { ts, detail: message, ...entry } = next.pop();
      assert.equal(new Date(ts).toISOString(), ts);
      assert.deepEqual(entry, { action: "framework.error", actor: null, ip: null, target: path.split("?")[0],
        ok: false, meta: { routerKind: "MSO HTTP Router", routeType: "route" } });
      if (typeof detail === "string") assert.equal(message, detail);
      else assert.match(message, detail);
      counts.audit++;
    }
    assert.deepEqual(next, previous);
    if (hold) {
      assert.equal(projection(), "hold:" + hold);
      counts.held++;
    } else if (compare) {
      assert.equal(projection(), createHash("sha256").update(r.body).digest("hex"));
      counts.digest++;
    }
    assert.deepEqual(state(), before);
    counts[path.startsWith(memory) ? "memory" : "threads"]++;
  }

  for (const path of [memory, chat]) {
    for (const headers of [{}, signed(2), signed(3), signed(4)]) {
      await check(path + "/?id=bad%2Fid", 401, err("Unauthorized"), { headers });
    }
    await check(path, 401, null, { method: "HEAD", headers: {} });
  }
  await check(memory, 200, empty, { compare: true });
  await check(chat, 200, { threads: [] });
  const a = { id: "mem_a", text: "example", createdAt: 7 };
  const b = { id: "mem_B-1", text: "🧪".repeat(250), createdAt: 7 };
  const c = { id: "mem_" + "x".repeat(80), text: "newest", createdAt: Number.MAX_SAFE_INTEGER };
  const write = (raw, mode = 0o600) => writeFileSync(file, raw, { mode });
  const valid = async (raw, memories) => {
    write(raw);
    await check(memory + "/?unused=1", 200, { memories }, { compare: true });
  };
  await valid(JSON.stringify([{ ...a, secret: "drop" }, b, c]), [c, a, b]);
  await check(memory, 200, null, { method: "HEAD" });
  await valid('[{"id":"mem_a","text":"first","text":"example","createdAt":7.0}]', [a]);
  await valid("[]".padEnd(2 * 1024 * 1024), []);
  const many = Array(1000).fill(a);
  await valid(JSON.stringify(many), many);
  // addMemory slices UTF-16 code units. A split pair survives JS JSON round trips.
  const split = { ...a, text: ("x".repeat(499) + "🧪").slice(0, 500) };
  await valid(JSON.stringify([split]), [split]);
  const arbitrary = { ...a, text: "left\ud800right" };
  await valid(JSON.stringify([arbitrary]), [arbitrary]);

  for (const [raw, hold, detail] of [
    ["{", "Decode", /^SyntaxError: JSON Parse error:/],
    ["{}", "Collection", "Error: Invalid or oversized memory store"],
    [JSON.stringify([...many, a]), "Collection", "Error: Invalid or oversized memory store"],
    [" ".repeat(2 * 1024 * 1024 + 1), "Storage", "Error: Unsafe memory store"],
    ...[{ id: "mem_" }, { createdAt: -1 }, { createdAt: 0.5 }, { createdAt: 2 ** 53 }, { text: "🧪".repeat(251) }]
      .map(v => [JSON.stringify([a, { ...a, ...v }]), "Record", "Error: Invalid memory record"]),
  ]) {
    write(raw);
    await check(memory + "/?private=omit", 500, bad, { hold, detail });
  }
  await check(memory, 500, null, { method: "HEAD", detail: "Error: Invalid memory record" });
  await check(memory, 401, err("Unauthorized"), { headers: signed(2) });
  unlinkSync(file);
  write("[]", 0o644);
  // umask may remove permission bits on creation. Set the fixture mode explicitly.
  chmodSync(file, 0o644);
  await check(memory, 500, bad, { hold: "Storage", detail: "Error: Unsafe memory store" });
  chmodSync(file, 0o600);
  const sibling = file + ".fixture";
  linkSync(file, sibling);
  await check(memory, 500, bad, { hold: "Storage", detail: "Error: Unsafe memory store" });
  unlinkSync(file);
  symlinkSync(sibling, file);
  await check(memory, 500, bad, { hold: "Storage", detail: /^Error: ELOOP:/ });

  mkdirSync(threads);
  const yaml = (name, data) => writeFileSync(join(threads, name), data);
  yaml("one.yml", "id: one\nupdatedAt: 4\nmessages: &m [yes, true, 2027-01-02]\nhistory: *m\ntext: |\n  A: B\n  next\n");
  yaml("two.yml", "id: another\ntitle: New\nupdatedAt: 8\ncreatedAt: 7\n");
  yaml("duplicate.yml", "id: duplicate\nid: conflict\n");
  yaml("corrupt.yml", "id: [");
  yaml("ignored.yaml", "id: ignored\n");
  yaml("scalar.yml", "hello");
  yaml("null.yml", "null");
  const list = { threads: [{ id: "another", title: "New", createdAt: 7, updatedAt: 8 },
    { id: "one", title: "Untitled", createdAt: 0, updatedAt: 4 }] };
  await check(chat, 200, list);
  await check(chat + "/?id=&id=one", 200, list);
  const values = ["yes", true, "2027-01-02"];
  await check(chat + "?id=%6Fne&id=two", 200, { id: "one", updatedAt: 4, messages: values, history: values, text: "A: B\nnext\n" });
  await check(chat + "?id=scalar", 200, "hello");
  await check(chat + "?id=two", 200, null, { method: "HEAD" });
  for (const id of ["absent", "corrupt", "duplicate", "ignored", "null", "a".repeat(64)]) {
    await check(chat + "?id=" + id, 404, missing);
  }
  for (const id of ["bad%2Fid", "with.dot", "a".repeat(65)]) {
    await check(chat + "/?id=" + id, 500, bad, { detail: "Error: invalid thread id" });
  }
  await check(chat + "?id=bad+id", 500, null, { method: "HEAD", detail: "Error: invalid thread id" });
  await f.stop(bun.child);
  // pinSecurityStorePath creates missing parents even during a GET.
  // A read-only reader must not silently replace this owner operation.
  const parent = join(f.home, "new-owner-store");
  const custom = join(parent, "memory.json");
  const other = await f.start(true, { OS_MEMORY_STORE: custom, OS_AUDIT_LOG: log });
  assert.equal(existsSync(parent), false);
  const events = audit();
  for (const [headers, status] of [[signed(2), 401], [owner, 200]]) {
    const r = await send(other.port, memory, { headers });
    assert.equal(r.status, status);
    assert.equal(existsSync(parent), status === 200);
    assert.equal(existsSync(custom), false);
    if (status === 200) assert.deepEqual(JSON.parse(r.body), empty);
    counts.memory++;
  }
  await f.stop(other.child);
  assert.deepEqual(audit(), events);
  const before = snapshot(f.home);
  const rust = await f.start(false, { MSO_BUN_ORIGIN: "http://127.0.0.1:" + bun.port });
  for (const path of [memory, chat]) {
    for (const method of ["GET", "HEAD", "POST", "DELETE", ...(path === chat ? ["PATCH"] : [])]) {
      const r = await send(rust.port, path, { method, headers: owner });
      assert.equal(r.status, 404);
      if (method !== "HEAD") assert.equal(JSON.parse(r.body).error, "not_ported");
      assert.equal(r.headers["x-mso-native-handler"], undefined);
      counts.unported++;
    }
  }
  await f.stop(rust.child);
  assert.deepEqual(snapshot(f.home), before);
  console.log("Bun owner contracts and offline projection only", counts);
} finally { await f.close(); }
