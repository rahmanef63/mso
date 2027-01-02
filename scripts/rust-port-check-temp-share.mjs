#!/usr/bin/env node
// HEAD and GET both mutate a single Bun index. Only use a disposable, synthetic store.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { shadowHome, signed } from "./lib/rust-port-home.mjs";
import { snapshot } from "./lib/rust-port-read-check.mjs";
import { send } from "./lib/rust-port-shadow.mjs";

const f = shadowHome({ BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" });
const base = "/api/v1/temp-share/", dir = join(f.home, ".mso/temp-shares"), index = join(dir, "index.json");
const id = "a".repeat(32), missing = "m".repeat(32), viewer = signed(3);
const createdAt = Date.now(), expiresAt = createdAt + 600_000, data = "synthetic";
function entry(key, downloadsLeft, expiry = expiresAt) {
  return { id: key, file: key + ".bin", name: "té st!.pdf", mimeType: "application/pdf",
    createdAt, expiresAt: expiry, downloadsLeft };
}
const store = (...rows) => ({ version: 1, entries: Object.fromEntries(rows.map(r => [r.id, r])) });
function expectStore(...rows) {
  assert.deepEqual(JSON.parse(readFileSync(index, "utf8")), store(...rows));
  assert.deepEqual(readdirSync(dir).sort(), ["index.json", ...rows.map(r => r.file)].sort());
  for (const r of rows) assert.equal(readFileSync(join(dir, r.file), "utf8"), data);
}
const counts = { HEAD: 0, GET: 0, unported: 0 };
try {
  const bun = await f.start(true, { OS_AUDIT_LOG: join(f.home, "audit") });
  async function request(method, target = id, headers = viewer) {
    counts[method]++;
    const r = await send(bun.port, base + target, { method, headers });
    if (method === "HEAD") assert.equal(r.body, "");
    assert.equal(r.headers["x-content-type-options"], "nosniff");
    assert.equal(r.headers["set-cookie"], undefined);
    if (r.status !== 200) {
      assert.equal(r.headers["cache-control"], "no-store");
      assert.equal(r.headers["x-temp-downloads-left"], undefined);
      if (method === "GET" && r.status === 404) assert.equal(r.body, "Not Found");
      if (method === "GET" && r.status === 401) assert.deepEqual(JSON.parse(r.body), {
        error: "unauthorized", detail: "Open MSO and sign in on this approved device, then open the link again.",
      });
    } else {
      if (method === "GET") assert.equal(r.body, data);
      const disposition = target.includes("?download=1") ? "attachment" : "inline";
      const expected = { "content-type": "application/pdf", "content-length": String(data.length),
        "content-disposition": disposition + "; filename=\"t_ st_.pdf\"; filename*=UTF-8''t%C3%A9%20st!.pdf",
        "cache-control": "private, no-store, no-cache, max-age=0, must-revalidate", pragma: "no-cache", expires: "0",
        "referrer-policy": "no-referrer", "content-security-policy": "default-src 'none'; sandbox",
        "cross-origin-resource-policy": "same-origin", "x-temp-link-expires": new Date(expiresAt).toISOString() };
      for (const [name, value] of Object.entries(expected)) assert.equal(r.headers[name], value, name);
    }
    return [r.status, r.headers["x-temp-downloads-left"]];
  }
  async function stable(method, target, headers, status, left) {
    const before = snapshot(f.home);
    assert.deepEqual(await request(method, target, headers), [status, left]);
    assert.deepEqual(snapshot(f.home), before);
  }
  await stable("HEAD", id, viewer, 404);
  assert.equal(existsSync(dir), false);
  mkdirSync(dir);
  const expired = entry("e".repeat(32), 3, createdAt - 1), empty = entry("z".repeat(32), 0);
  const active = entry(id, 2), lost = entry(missing, 3);
  for (const r of [active, expired, empty]) writeFileSync(join(dir, r.file), data);
  writeFileSync(index, JSON.stringify(store(active, expired, empty, lost)));
  for (const method of ["HEAD", "GET"]) {
    await stable(method, id, {}, 401);
    await stable(method, "bad", signed(4), 401);
    await stable(method, "bad", viewer, 404);
  }
  assert.deepEqual(await request("HEAD", id + "/?download=1&download=0", signed(2)), [200, "2"]);
  assert.deepEqual(JSON.parse(readFileSync(index, "utf8")), store(active, lost));
  for (const r of [expired, empty]) {
    assert.equal(existsSync(join(dir, r.file)), false);
    await stable("HEAD", r.id, viewer, 404);
  }
  assert.deepEqual(await request("HEAD", missing), [404, undefined]);
  expectStore(active);
  await stable("HEAD", id + "?download=true", viewer, 200, "2");
  await stable("HEAD", missing, viewer, 404);
  const before = snapshot(dir);
  assert.deepEqual(await request("GET", missing), [404, undefined]);
  assert.notDeepEqual(snapshot(dir), before);
  expectStore(active);
  assert.deepEqual(await request("GET", id + "?download=1", signed(1)), [200, "1"]);
  expectStore(entry(id, 1));
  await stable("HEAD", id, viewer, 200, "1");
  const race = await Promise.all([request("GET"), request("GET", id, signed(2))]);
  assert.deepEqual(race.sort(([a], [b]) => a - b), [[200, "0"], [404, undefined]]);
  expectStore();
  await stable("HEAD", id, viewer, 404);
  for (const method of ["HEAD", "GET"]) {
    writeFileSync(index, JSON.stringify(store(expired)));
    writeFileSync(join(dir, expired.file), data);
    assert.deepEqual(await request(method, expired.id), [404, undefined]);
    expectStore();
    writeFileSync(index, JSON.stringify(store(lost)));
    assert.deepEqual(await request(method, missing), [404, undefined]);
    expectStore();
  }
  writeFileSync(index, "{bad");
  for (const method of ["GET", "HEAD"]) await stable(method, id, viewer, 404);
  await f.stop(bun.child);
  writeFileSync(index, JSON.stringify(store(active)));
  writeFileSync(join(dir, active.file), data);
  const rust = await f.start(false, { MSO_BUN_ORIGIN: "http://127.0.0.1:" + bun.port });
  const intact = snapshot(f.home);
  for (const method of ["HEAD", "GET"]) {
    const r = await send(rust.port, base + id, { method, headers: viewer });
    assert.equal(r.status, 404);
    assert.equal(r.headers["x-mso-native-handler"], undefined);
    if (method === "GET") assert.equal(JSON.parse(r.body).error, "not_ported");
    counts.unported++;
  }
  assert.deepEqual(snapshot(f.home), intact);
  expectStore(active);
  console.log("Bun temp share authority", counts);
} finally {
  await f.close();
}
