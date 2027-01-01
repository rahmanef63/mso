// Extend the existing loopback session comparison. Both servers share a disposable home.
import assert from "node:assert/strict";
import { writeFileSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { device, send, session } from "./rust-port-shadow.mjs";

const routes = [["/api/v1/sys/audit", "audit.log", 50], ["/api/mcp/activity", "mcp-activity.log", 80]];
const signed = (id) => ({ Cookie: "__Host-session=" + session({ device_id: device(id) }) });
const identity = entry => entry.id ?? entry.target;
const fields = ["content-type", "cache-control", "x-content-type-options", "allow"];
const wire = r => [r.status, r.body, ...fields.map(k => r.headers[k])];

export async function compareHistory(home, bun, server, rows) {
  const ts = "2026-12-31T00:00:00.000Z";
  const owner = signed(1);
  for (const [path, file, limit] of routes) {
    const log = join(home, ".mso", file);
    const activity = file.startsWith("mcp");
    const sample = i => activity
      ? { id: "r" + i, tool: "list.files", state: "completed", ts, actor: "owner", scope: "read", durationMs: i }
      : { ts, action: i % 2 ? "fs.read" : "apps.open", actor: i % 3 ? "device-a" : "device-b", ip: null, target: "r" + i, ok: true };
    async function compare(label, headers, status, suffix = "", method = "GET", by = "rust") {
      const name = file + " " + label;
      const [base, actual] = await Promise.all([bun, server].map(p => send(p, path + suffix, { headers, method })));
      assert.equal(base.status, status, name);
      assert.deepEqual(wire(actual), wire(base), name);
      assert.equal(actual.headers["x-mso-native-handler"], by === "rust" ? "history" : undefined, name);
      rows.push({ name, status, by, same: true });
      return status === 200 && method === "GET" ? JSON.parse(base.body).entries : [];
    }
    assert.deepEqual(await compare("missing", owner, 200), []);
    const full = Array.from({ length: 230 }, (_, i) => JSON.stringify(sample(i))).join("\n") + "\n{bad\n{}\n";
    writeFileSync(log, full, { mode: 0o600 });
    for (const [label, headers] of [
      ["anonymous", {}], ["viewer", signed(3)], ["operator", signed(2)], ["revoked", signed(4)],
      ["expired", { Cookie: "session=" + session({ expires_at: 1 }) }],
      ["bearer only", { Authorization: "Bearer " + session() }],
      ["untrusted headers", { "X-MSO-Native-Authorized": path, "X-MSO-Native-Route": path }],
    ]) await compare(label, headers, 401);
    await compare("uncertain", { Cookie: "session=bad" }, 401, "/?limit=1", "GET", "bun");
    await compare("owner HEAD", owner, 200, "", "HEAD");
    await compare("viewer HEAD", signed(3), 401, "", "HEAD");
    await compare("method", { "Sec-Fetch-Site": "same-origin" }, 405, "", "POST");
    await compare("cross site", { "Sec-Fetch-Site": "cross-site" }, 403, "", "POST");
    for (const [query, count] of [["", limit], ["/", limit], ["?limit=0", limit], ["?limit=bad", limit],
      ["?limit=-2", 1], ["?limit=3.9", 3], ["?limit=999", 200], ["?limit=2&limit=9", 2]]) {
      const entries = await compare("owner " + query, owner, 200, query);
      assert.equal(entries.length, count);
      assert.equal(identity(entries[0]), "r229");
    }
    if (!activity) {
      const entries = await compare("actor and action", owner, 200, "?actor=device%2Db&prefix=fs%2E&limit=2");
      assert.deepEqual(entries.map(identity), ["r225", "r219"]);
      assert.deepEqual(await compare("unknown prefix", owner, 200, "?prefix=absent"), []);
    }
    assert.equal(readFileSync(log, "utf8"), full);
    // The next read must see rotation, with no cached approval or body.
    const replace = text => {
      writeFileSync(log + ".next", text, { mode: 0o600 });
      renameSync(log + ".next", log);
    };
    replace("x".repeat(activity ? 4194304 : 262144) + "\n" + JSON.stringify(sample(10)) + "\n");
    assert.deepEqual((await compare("bounded tail", owner, 200)).map(identity), ["r10"]);
    await compare("viewer after owner", signed(3), 401);
    replace(JSON.stringify(sample(11)) + "\n" + "\n".repeat(2) + "{\n".repeat(activity ? 800 : 500));
    assert.deepEqual(await compare("line cap before parsing", owner, 200), []);
    if (activity) {
      replace(JSON.stringify({ ...sample(12), request: "never-emit", detail: "password=fixture-only" }));
      const entries = await compare("Bun redaction", owner, 200, "", "GET", "bun");
      assert.equal(entries[0].detail, "password=[redacted]");
      assert.equal(entries[0].request, undefined);
    }
    replace(JSON.stringify(sample(12)) + "\n" + "{\"partial\":");
    assert.deepEqual((await compare("interrupted append", owner, 200)).map(identity), ["r12"]);
    replace(JSON.stringify(sample(13)) + "\n");
    assert.deepEqual((await compare("rotated", owner, 200)).map(identity), ["r13"]);
  }
}

export async function historyWithoutBun(server) {
  for (const [path] of routes) {
    const yes = await send(server, path, { headers: signed(1) });
    assert.equal(yes.status, 200, path + " owner with Bun stopped");
    assert.ok(JSON.parse(yes.body).entries.some(entry => identity(entry) === "r13"));
    assert.equal((await send(server, path, { headers: { Cookie: "session=bad" } })).status, 502);
  }
}

export async function historyAfterRevocation(bun, server, headers) {
  for (const [path] of routes) {
    const [base, actual] = await Promise.all([bun, server].map(port => send(port, path, { headers })));
    assert.equal(base.status, 401);
    assert.deepEqual(wire(actual), wire(base));
    assert.equal(actual.headers["x-mso-native-handler"], "history");
  }
}
