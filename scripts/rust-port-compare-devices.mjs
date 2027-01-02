#!/usr/bin/env node
// No credentials, stores, audit trails or commands from the real installation.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:http";
import { shadowHome, signed } from "./lib/rust-port-home.mjs";
import { checkReads, snapshot } from "./lib/rust-port-read-check.mjs";
import { device, send, session } from "./lib/rust-port-shadow.mjs";

const path = "/api/auth/devices";
const cookie = fields => ({ Cookie: "__Host-session=" + session(fields) });
const owner = signed(1);
const forbidden = [403, "GET", "Owner role required"];
const file = home => join(home, ".mso/auth-devices.json");
const source = home => JSON.parse(readFileSync(file(home), "utf8"));
const hidden = "aced".repeat(16);
function observe(r) {
  if (r.status === 200) {
    assert.equal(r.headers["cache-control"], "no-store");
    const text = Buffer.from(r.body, "base64").toString();
    assert.ok(!text.includes(hidden) && !text.includes("secretHash") && !text.includes("privateField"));
  } else assert.equal(r.headers["cache-control"], undefined);
}

await checkReads("devices", {}, () => ({
  cases: [
    [path, owner, 200], [path + "/?full=1", owner, 200], [path, {}, ...forbidden],
    [path, signed(2), ...forbidden], [path, signed(3), ...forbidden], [path, signed(4), ...forbidden],
    [path, signed(9), ...forbidden], [path, cookie({ expires_at: 1 }), ...forbidden],
    [path, cookie({ issued_at: 999 }), ...forbidden], [path, cookie({ issued_at: 1000 }), 200],
    [path, cookie({ cookie_epoch: "old-epoch-00000000" }), ...forbidden],
    [path, cookie({ cookie_scope: "domain:example.com" }), ...forbidden],
    [path, { Cookie: "session=malformed" }, ...forbidden],
    [path, { Cookie: "session=bad.signature" }, ...forbidden],
    [path, { Cookie: "session=" + session() }, 200],
    [path, { Cookie: "session=" + session() + "; " + signed(3).Cookie }, ...forbidden],
    [path, { Cookie: "__Host-session=bad; " + owner.Cookie }, 200],
    [path, { ...owner, "X-Forwarded-Host": "other.test", "Sec-Fetch-Site": "cross-site" }, 200],
    [path, owner, 200, "HEAD"], [path + "/", signed(3), 403, "HEAD"],
    [path, owner, 405, "OPTIONS"], [path, owner, 405, "PUT"],
    [path, { Cookie: "session=" }, 405, "PUT"], [path, {}, 403, "PATCH"],
    [path, { Origin: "https://mso.example.com:443" }, 405, "DELETE"],
    [path, { Origin: "https://elsewhere.test", ...owner }, 403, "PUT"],
    [path, { "Sec-Fetch-Site": "cross-site" }, 403, "DELETE", "cross_origin_blocked"],
  ],
  afterProbe: observe,
  unported: [[path, "POST"], [path + "/", "POST"], [path + "/other", "GET"]],
}));

for (const override of ["~/list.json", "absolute"]) {
  await checkReads("devices", {}, home => {
    const data = source(home);
    const revision = "a".repeat(36);
    const secret = { secretHash: hidden, privateField: hidden };
    data.approved = {
      [device(9)]: { ...secret, label: "---  Example\n · 😶 $device", roleRevision: revision },
      [device(1)]: { ...secret, label: "a".repeat(90), role: "owner", approvedAt: 1000, lastSeen: 7 },
      [device(2)]: { label: "😶", role: "future", approvedAt: "bad", roleRevision: "A".repeat(36) },
      [device(3)]: { ...secret, label: 1, role: null, sessionsRevokedAt: 1000 },
      [device(4)]: null, [device(5)]: [], invalid: secret,
    };
    data.pending = {
      ["B".repeat(16)]: { ...secret, ip: "𐐀".repeat(62), firstSeen: 1, lastSeen: 10, attempts: 5.8 },
      [device(6)]: { ...secret, label: " --- ", firstSeen: 3, lastSeen: 3, attempts: -2 },
      [device(7)]: false, invalid: secret,
      [device(8)]: { ip: "a".repeat(119) + "𐐀", firstSeen: 1.125, lastSeen: 7.5 },
    };
    data.sessionPolicy.privateField = hidden;
    data.extra = hidden;
    const dest = join(home, "list.json");
    writeFileSync(dest, JSON.stringify(data), { mode: 0o600 });
    return {
      runtime: { OS_DEVICE_STORE: override === "absolute" ? dest : override },
      cases: [[path, signed(9), 200], [path, owner, 200], [path, signed(2), ...forbidden],
        [path, signed(3), ...forbidden], [path, signed(4), ...forbidden]],
      afterProbe(r) {
        observe(r);
        if (r.status !== 200) return;
        const v = JSON.parse(Buffer.from(r.body, "base64").toString());
        assert.equal(v.approved[device(9)].roleRevision, revision);
        assert.equal(v.approved[device(2)].role, "viewer");
        assert.equal(v.pending[device(6)].attempts, 1);
        assert.equal(v.pending["B".repeat(16)].ip.length, 120);
        assert.equal(v.sessionPolicy.epoch, data.sessionPolicy.epoch);
      },
    };
  });
}
await checkReads("devices", { NEXT_PUBLIC_OS_DEMO: "1" }, () => ({
  cases: [[path, owner, ...forbidden], [path, {}, ...forbidden]], afterProbe: observe,
}));

// Keep a live loopback trap to detect even an attempted upstream fallback.
const f = shadowHome();
let hits = 0, refusals = 0;
const trap = createServer((_, res) => { hits++; res.writeHead(200); res.end(); });
try {
  await new Promise(resolve => trap.listen(0, "127.0.0.1", resolve));
  const server = await f.start(false, { MSO_BUN_ORIGIN: "http://127.0.0.1:" + trap.address().port });
  const base = source(f.home);
  const store = file(f.home);
  const probe = async (status, headers = owner) => {
    const before = snapshot(f.home);
    const r = await send(server.port, path, { headers });
    assert.equal(r.status, status);
    if (status === 502) {
      assert.equal(r.headers["x-mso-native-handler"], undefined);
      assert.equal(r.body, "");
      refusals++;
    } else assert.equal(r.headers["x-mso-native-handler"], "devices");
    assert.deepEqual(snapshot(f.home), before);
    return r;
  };
  const replace = value => {
    writeFileSync(store + ".new", typeof value === "string" ? value : JSON.stringify(value), { mode: 0o600 });
    renameSync(store + ".new", store);
  };
  await probe(200);
  await probe(502, { ...owner, Host: "other.test" });
  await probe(502, { Cookie: "session=" + session({}, "different-fixture-secret".repeat(2)) });
  await probe(502, cookie({ ephemeral_viewer: true, device_id: "ephemeral-viewer-" + "a".repeat(32) }));
  const actor = base.approved[device(1)];
  for (const change of [{ role: "operator" }, { sessionsRevokedAt: Date.now() + 1000 }]) {
    replace({ ...base, approved: { [device(1)]: { ...actor, ...change } } });
    await probe(403);
  }
  for (const damaged of ["{", [], { ...base, pending: [] }, { ...base, sessionPolicy: undefined },
    { ...base, sessionPolicy: { ...base.sessionPolicy, scope: "domain:example.com" } },
    { ...base, extra: "x".repeat(4 * 1024 * 1024) }]) {
    replace(damaged);
    await probe(502);
  }
  replace({ ...base, pending: { [device(7)]: { firstSeen: null } } });
  const start = Date.now();
  const pending = JSON.parse((await probe(200)).body).pending[device(7)];
  assert.ok(pending.firstSeen >= start && pending.lastSeen <= Date.now());
  replace(base);
  await probe(200);
  renameSync(store, store + ".valid");
  await probe(502);
  symlinkSync(store + ".valid", store);
  if (process.platform === "linux") await probe(502);
  renameSync(store, store + ".link");
  mkdirSync(store);
  await probe(502);
  assert.equal(hits, 0);
  console.log("Device snapshot changes and fail-closed checks", { refusals, upstreamRequests: hits });
} finally {
  trap.close();
  await f.close();
}
