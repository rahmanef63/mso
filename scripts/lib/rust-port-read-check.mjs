// Compare exact bytes, security policy, role behavior and file metadata on synthetic reads.
import assert from "node:assert/strict";
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { SECRET, send } from "./rust-port-shadow.mjs";
import { shadowHome } from "./rust-port-home.mjs";

const fields = ["content-type", "cache-control", "allow", "x-content-type-options", "content-security-policy",
  "x-frame-options", "referrer-policy", "x-mso-feature-version", "set-cookie"];
export function snapshot(home) {
  return readdirSync(home, { recursive: true }).sort().map(p => {
    const s = lstatSync(join(home, p), { bigint: true });
    return [p, s.size, s.mode, s.ino, s.mtimeNs, s.ctimeNs];
  });
}
export async function checkReads(marker, settings, prepare) {
  const f = shadowHome({ BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0", ...settings });
  const baseline = process.argv.includes("--baseline");
  let observe;
  async function probe(port, [target, headers, status, method = "GET", error], native) {
    const r = await send(port, target, { headers, method, encoding: "base64" });
    assert.equal(r.status, status, target + " " + method + " got " + r.status);
    assert.equal(r.headers["x-mso-native-handler"], native ? marker : undefined, target);
    assert.equal(r.headers["x-content-type-options"], "nosniff");
    assert.equal(r.headers["set-cookie"], undefined);
    if (error) assert.equal(JSON.parse(Buffer.from(r.body, "base64")).error, error, target);
    if (method === "HEAD") assert.equal(r.body, "");
    observe?.(r, native);
    return [r.status, r.body, ...fields.map(k => r.headers[k] ?? null)];
  }
  try {
    const { cases, fallback, unported = [], runtime = {}, afterProbe } = prepare(f.home);
    observe = afterProbe;
    const bun = await f.start(true, runtime);
    const before = snapshot(f.home);
    const expected = [];
    for (const test of cases) expected.push(await probe(bun.port, test, false));
    const upstream = { ...runtime, MSO_BUN_ORIGIN: "http://127.0.0.1:" + bun.port };
    const uncertain = { ...upstream, OS_SESSION_SECRET: SECRET + "-different" };
    if (fallback !== undefined && !baseline) {
      const pass = await f.start(false, uncertain);
      assert.deepEqual(await probe(pass.port, cases[fallback], false), expected[fallback]);
      await f.stop(pass.child);
    }
    await f.stop(bun.child);
    assert.deepEqual(snapshot(f.home), before, "Bun changed synthetic home");
    if (!baseline) {
      const rust = await f.start(false, upstream);
      assert.notEqual(rust.port, bun.port);
      for (const [i, test] of cases.entries()) {
        assert.deepEqual(await probe(rust.port, test, true), expected[i], marker + " " + test[0] + " #" + i);
      }
      for (const [target, method] of unported) {
        const r = await send(rust.port, target, { method });
        assert.equal(r.status, 404);
        assert.equal(JSON.parse(r.body).error, "not_ported");
      }
      await f.stop(rust.child);
      if (fallback !== undefined) {
        const offline = await f.start(false, uncertain);
        const [path, headers] = cases[fallback];
        const r = await send(offline.port, path, { headers });
        assert.equal(r.status, 502);
        assert.equal(r.headers["x-mso-native-handler"], undefined);
        await f.stop(offline.child);
      }
      assert.deepEqual(snapshot(f.home), before, "Rust changed synthetic home");
    }
    console.log(marker, baseline ? "Bun baseline" : "matched offline", cases.length,
      { fallback: !baseline && fallback !== undefined, unported: baseline ? 0 : unported.length });
  } finally {
    await f.close();
  }
}
