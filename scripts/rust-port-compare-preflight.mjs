#!/usr/bin/env node
// OPTIONS only on Bun. Exercise adjacent methods solely on the offline development listener.
import assert from "node:assert/strict";
import { lstatSync, readdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { shadowHome, signed } from "./lib/rust-port-home.mjs";
import { send } from "./lib/rust-port-shadow.mjs";

const baseline = process.argv.includes("--baseline");
const paths = ["/oauth/register", "/api/integrations/setup"];
const main = "https://mso.example.com";
const ui = "https://mso-ui.example.com";
const client = "https://client.example.test";
const https = { "X-Forwarded-Proto": "HTTPS, http" };
const cases = [
  ["standard", {}],
  ["disabled", { OS_MCP_ENABLED: undefined }],
  ["invalid", { OS_MCP_ENABLED: "true" }],
  ["demo", { NEXT_PUBLIC_OS_DEMO: "1" }],
  ["unset", { OS_PUBLIC_ORIGIN: undefined }],
  ["alternate", { OS_PUBLIC_ORIGIN: " ", NEXT_PUBLIC_APP_URL: main }],
  ["malformed", { OS_PUBLIC_ORIGIN: "not a url", APP_URL: main }],
  ["credentials", { OS_PUBLIC_ORIGIN: "https://user:pass@mso.example.com" }],
  ["local", { OS_PUBLIC_ORIGIN: "http://127.0.0.2:8088" }],
  ["custom", { OS_PUBLIC_ORIGIN: main + ":443/a", OS_MCP_UI_ORIGIN: client + "/app",
    OS_MCP_BROWSER_ORIGINS: "bad, " + client + "/web, " }],
  ["bad-ui", { OS_MCP_UI_ORIGIN: "http://external.example.test" }],
];
function probes(port) {
  return [
    [null], ["null"], ["bad"], ["https://other.test"], [main], [main + "/path"], [ui],
    [main, signed(1)], [main, signed(2)], [main, signed(3)], [main, signed(4)],
    [main, { Cookie: "session=invalid", Authorization: "Bearer fixture" }],
    ["https://chatgpt.com"], ["https://chatgpt.com", https], ["https://chat.openai.com", https],
    ["https://chatgpt.com", { ...https, Host: "other.test", "X-Forwarded-Host": "mso.example.com" }],
    [client, https], [client, { ...https, "Access-Control-Request-Method": "POST" }],
    ["http://localhost:4005"], ["http://localhost:" + port], ["https://localhost:" + port, https],
    ["http://127.0.0.2:8088", { Host: "127.0.0.2:8088" }],
    ["https://[::1]:8443", { ...https, Host: "[::1]:8443" }],
    ["https://other.test", { "X-Forwarded-Proto": "invalid" }],
    [main, { "Sec-Fetch-Site": "cross-site", "Access-Control-Request-Headers": "authorization" }],
  ];
}
const fields = ["access-control-allow-origin", "access-control-allow-methods", "access-control-allow-headers",
  "access-control-expose-headers", "access-control-max-age", "access-control-allow-credentials", "vary", "allow",
  "cache-control", "content-type", "referrer-policy", "x-content-type-options", "x-robots-tag",
  "strict-transport-security", "permissions-policy", "set-cookie"];
function snapshot(home) {
  return readdirSync(home, { recursive: true }).sort().map(file => {
    const s = lstatSync(join(home, file), { bigint: true });
    return [file, s.ino, s.mode, s.size, s.mtimeNs, s.ctimeNs];
  });
}
const totals = new Map(paths.map(p => [p, {}]));
let refusals = 0;
async function compare(port, name, settings, expected) {
  const rows = [];
  const enabled = settings.OS_MCP_ENABLED === "1" && settings.NEXT_PUBLIC_OS_DEMO !== "1";
  for (const path of paths) {
    for (const [i, [origin, h]] of probes(port).entries()) {
      const headers = origin ? { Origin: origin, ...h } : {};
      const suffix = ["", "/", "?fixture=1", "/?fixture=1"][i % 4];
      const r = await send(port, path + suffix, { method: "OPTIONS", headers });
      const label = name + " " + path + " probe " + i;
      const allow = r.headers["access-control-allow-origin"];
      assert.equal(r.headers["x-mso-native-handler"], expected ? "preflight" : undefined, label);
      assert.equal(r.headers["x-content-type-options"], "nosniff", label);
      assert.equal(r.headers["set-cookie"], undefined, label);
      assert.equal(r.headers["access-control-allow-credentials"], undefined, label);
      if (path === paths[1]) {
        assert.ok([204, 403].includes(r.status), label);
        assert.equal(r.headers["cache-control"], "no-store, private");
        assert.equal(allow, r.status === 204 ? origin : undefined, label);
      } else if (!enabled) {
        assert.equal(r.status, 404, label);
        assert.equal(r.body, "Not Found");
      } else {
        assert.equal(r.status, 204, label);
        assert.equal(allow, "*", label);
      }
      if (r.status === 204) assert.equal(r.body, "", label);
      else assert.equal(allow, undefined, label);
      const values = fields.map(k => r.headers[k] ?? null);
      // Only the ephemeral port in the echoed local Origin differs.
      if (allow && allow === origin && [19, 20].includes(i)) values[0] = allow.replace(":" + port, ":PORT");
      const row = [r.status, r.body, ...values];
      if (expected) assert.deepEqual(row, expected[rows.length], label);
      else {
        const counts = totals.get(path);
        counts[r.status] = (counts[r.status] ?? 0) + 1;
      }
      rows.push(row);
    }
    if (expected) {
      for (const method of ["GET", "HEAD", "POST", "DELETE", "PUT"]) {
        const r = await send(port, path, { method });
        assert.equal(r.status, 404);
        assert.equal(r.headers["x-mso-native-handler"], undefined);
        assert.equal(r.headers.allow, undefined);
        assert.equal(r.headers["cache-control"], "no-store");
        if (method !== "HEAD") assert.equal(JSON.parse(r.body).error, "not_ported");
        refusals++;
      }
      assert.equal(JSON.parse((await send(port, path + "/extra", { method: "OPTIONS" })).body).error, "not_ported");
      refusals++;
    }
  }
  return rows;
}
for (const [name, overrides] of cases) {
  const settings = { OS_MCP_ENABLED: "1", ...overrides };
  const f = shadowHome({ ...settings, BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" });
  try {
    // The Bun handler imports an existing logo at module initialization.
    symlinkSync(fileURLToPath(new URL("../public", import.meta.url)), join(f.home, "../public"), "dir");
    const bun = await f.start(true);
    const before = snapshot(f.home);
    const expected = await compare(bun.port, name, settings);
    await f.stop(bun.child);
    assert.deepEqual(snapshot(f.home), before, "Bun wrote to " + name);
    if (!baseline) {
      const rust = await f.start(false, { MSO_BUN_ORIGIN: "http://127.0.0.1:" + bun.port });
      assert.notEqual(rust.port, bun.port);
      await compare(rust.port, name, settings, expected);
      for (const target of ["/mcp", "/oauth/token", "/api/integrations"]) {
        const r = await send(rust.port, target, { method: "OPTIONS" });
        assert.equal(JSON.parse(r.body).error, "not_ported");
        refusals++;
      }
      await f.stop(rust.child);
      assert.deepEqual(snapshot(f.home), before, "Rust wrote to " + name);
    }
  } finally {
    await f.close();
  }
}
console.log(baseline ? "Bun OPTIONS" : "Native OPTIONS matched offline", Object.fromEntries(totals), { refusals });
