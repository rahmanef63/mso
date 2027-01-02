// Disposable Linux fixture for the two owner Files POSTs. No paths, roots,
// server address, store contents or signing key come from the caller.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { chmodSync, closeSync, constants, fstatSync, mkdirSync, openSync, readdirSync,
  readFileSync, readlinkSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { shadowHome } from "./rust-port-home.mjs";
import { device, send, session } from "./rust-port-shadow.mjs";

export const routes = ["mkdir", "write"];
export const target = name => "/api/v1/fs/" + name;

// Capture file contents, identity and permissions without following links.
// Keep each observation immutable even across several atomic replacements.
export function inspect(path) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (error.code === "ELOOP") return Object.freeze({ link: readlinkSync(path) });
    throw error;
  }
  try {
    const s = fstatSync(fd, { bigint: true });
    assert.ok(s.isDirectory() || s.isFile());
    return Object.freeze({
      mode: Number(s.mode & 0o7777n), uid: s.uid, gid: s.gid, ino: s.ino,
      mtime: s.mtimeNs, ctime: s.ctimeNs,
      data: s.isFile() ? readFileSync(fd, "utf8") : null,
    });
  } finally { closeSync(fd); }
}

export function capture(home) {
  const rows = [];
  function visit(parent) {
    for (const leaf of readdirSync(join(home, parent)).sort()) {
      const name = join(parent, leaf);
      const entry = inspect(join(home, name));
      rows.push([name, entry]);
      if (entry.data === null) visit(name);
    }
  }
  visit("");
  return Object.freeze(Object.fromEntries(rows));
}

// Only the named entries and the timestamps of their parents may change.
export function delta(before, after, changed = [], touched = []) {
  const allow = new Set(changed);
  const parents = new Set(touched);
  for (const name of changed) {
    assert.notDeepEqual(before[name], after[name], name);
    parents.add(name.slice(0, name.lastIndexOf("/")));
  }
  for (const name of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (allow.has(name)) continue;
    if (parents.has(name)) {
      assert.equal(before[name].data, null);
      assert.deepEqual(after[name], { ...before[name], mtime: after[name].mtime, ctime: after[name].ctime }, name);
    } else assert.deepEqual(after[name], before[name], name);
  }
}

export function fixture() {
  if (process.platform !== "linux") throw new Error("Linux descriptor fixture required");
  const secret = randomBytes(36).toString("hex");
  const f = shadowHome({ OS_SESSION_SECRET: secret, BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" });
  const home = f.home, root = join(home, "box");
  const settings = { OS_FS_WRITE_ROOTS: root, OS_FS_READ_ROOTS: home, MSO_HOME: join(home, ".mso") };
  const store = join(home, ".mso/auth-devices.json");
  const records = JSON.parse(readFileSync(store, "utf8"));
  records.approved[device(5)] = { label: "second fixture owner", approvedAt: 1, role: "owner" };
  writeFileSync(store, JSON.stringify(records));
  for (const dir of ["box", "box/existing", "box-sibling"]) mkdirSync(join(home, dir), { mode: 0o700 });
  for (const name of ["box/script", "box/rollback", "box-sibling/sentinel"]) {
    writeFileSync(join(home, name), "original", { mode: 0o600 });
  }
  chmodSync(join(root, "script"), 0o750);
  symlinkSync("../box-sibling", join(root, "escape"));
  symlinkSync("../box-sibling/sentinel", join(root, "link"));
  symlinkSync("existing", join(root, "inside"));
  const preload = join(home, "../faults.mjs");
  // Inject only two filesystem failures in this disposable Bun child. Do not
  // depend on the uid being unable to bypass chmod for a permission test.
  writeFileSync(preload, `
    import { promises as fs } from "node:fs";
    const { mkdir, rename } = fs;
    function denied() {
      throw Object.assign(new Error("synthetic permission failure"), { code: "EACCES" });
    }
    fs.rename = (from, to) => to.endsWith("/rollback") && from.includes("/rollback.tmp-")
      ? denied() : rename(from, to);
    fs.mkdir = (path, options) => typeof path === "string" && path.endsWith("/deny-leaf")
      ? denied() : mkdir(path, options);
  `);
  let serial = 0;
  async function start(bun, overrides = {}, faults = false) {
    const log = join(home, "../audit-" + serial++ + ".jsonl");
    writeFileSync(log, "", { mode: 0o600 });
    const server = await f.start(bun, { ...settings, OS_AUDIT_LOG: log, ...overrides }, faults ? preload : undefined);
    async function audit(count) {
      for (let i = 0; i < 150; i++) {
        const lines = readFileSync(log, "utf8").split("\n").slice(0, -1);
        if (lines.length >= count) {
          assert.equal(lines.length, count);
          return lines.map(line => {
            const { ts, ...record } = JSON.parse(line);
            assert.equal(new Date(ts).toISOString(), ts);
            return record;
          });
        }
        await delay(10);
      }
      throw new Error("missing audit event " + count);
    }
    const post = (name, input, { actor = 1, headers = {}, suffix = "" } = {}) => {
      assert.ok(routes.includes(name));
      const Cookie = actor ? "__Host-session=" + session({ device_id: device(actor) }, secret) : "";
      const body = typeof input === "string" ? input : JSON.stringify(input);
      return send(server.port, target(name) + suffix, {
        method: "POST", headers: { Cookie, "Sec-Fetch-Site": "same-origin",
          "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(body)), ...headers },
        body,
      });
    };
    const grant = name => send(server.port, "/api/auth/me", { headers: {
      Cookie: "__Host-session=" + session({}, secret),
      "X-MSO-Native-Files": target(name),
      "X-MSO-Native-View": process.geteuid() + ":" + readlinkSync("/proc/self/ns/mnt"),
    } });
    return { ...server, post, audit, grant };
  }
  return { home, root, start, stop: f.stop, close: f.close };
}

export function response(r, status, payload) {
  assert.equal(r.status, status, r.body);
  assert.equal(r.body, JSON.stringify(payload));
  assert.equal(r.headers["content-type"], "application/json");
  assert.equal(r.headers["x-content-type-options"], "nosniff");
  for (const key of ["x-mso-native-handler", "set-cookie", "allow", "cache-control"]) {
    assert.equal(r.headers[key], undefined);
  }
}
