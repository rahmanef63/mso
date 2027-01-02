#!/usr/bin/env node
// Public OAuth metadata only. No login, registration, provider or token calls.
import assert from "node:assert/strict";
import { shadowHome, signed } from "./lib/rust-port-home.mjs";
import { send } from "./lib/rust-port-shadow.mjs";

const paths = [
  "/.well-known/oauth-authorization-server",
  "/.well-known/oauth-protected-resource",
  "/.well-known/oauth-protected-resource/mcp",
];
const fields = [
  "content-type", "cache-control", "allow", "x-content-type-options",
  "access-control-allow-origin", "access-control-allow-methods",
  "access-control-allow-headers", "access-control-max-age",
  "access-control-allow-credentials", "set-cookie", "vary",
  "strict-transport-security", "permissions-policy", "x-robots-tag", "cdn-cache-control",
  "cloudflare-cdn-cache-control",
];
const cross = { Origin: "https://other.example.test", "Sec-Fetch-Site": "cross-site",
  "X-Forwarded-Host": "ignored.example.test", "X-Forwarded-Proto": "HTTPS, http" };
const probes = [
  ["OPTIONS", ""], ["OPTIONS", "/?x=1", { ...cross, "Access-Control-Request-Method": "GET" }],
  ["OPTIONS", "", signed(3)], ["OPTIONS", "", { Cookie: "session=invalid" }],
  ["GET", ""], ["GET", "/", signed(3)], ["GET", "?x=ignored", signed(2)],
  ["GET", "", signed(1)], ["GET", "", signed(4)],
  ["GET", "", { Cookie: "session=invalid", Authorization: "Bearer fixture" }],
  ["GET", "", cross], ["GET", "", { Host: "EXAMPLE.test:8088", "X-Forwarded-Proto": "invalid" }],
  ["GET", "/", { Host: "[::1]:8443", "X-Forwarded-Proto": "https" }],
  ["HEAD", ""], ["HEAD", "/", cross],
  ["TRACE", ""], ["POST", "", cross], ["DELETE", "/", { "Sec-Fetch-Site": "same-origin" }],
];
const scenarios = [
  ["absent", { OS_MCP_ENABLED: undefined }, false],
  ["disabled", { OS_MCP_ENABLED: "0" }, false],
  ["invalid", { OS_MCP_ENABLED: "true" }, false],
  ["demo", { NEXT_PUBLIC_OS_DEMO: "1" }, false],
  ["pinned", { OS_PUBLIC_ORIGIN: " https://EXAMPLE.test:443/base?q=1#x " }, true, "https://example.test"],
  ["alternate", { OS_PUBLIC_ORIGIN: " ", NEXT_PUBLIC_APP_URL: "http://LOCALHOST:8888/a" }, true, "http://localhost:8888"],
  ["third", { OS_PUBLIC_ORIGIN: "", APP_URL: "https://bücher.example:9443" }, true, "https://xn--bcher-kva.example:9443"],
  ["dynamic", { OS_PUBLIC_ORIGIN: undefined }, true],
  ["malformed", { OS_PUBLIC_ORIGIN: "invalid", APP_URL: "https://ignored.example.test" }, true],
  ["scheme", { OS_PUBLIC_ORIGIN: "ftp://invalid.test" }, true],
];
const preflight = process.argv.includes("--preflight");
const baseline = process.argv.includes("--baseline");
const counts = {};
async function collect(port, enabled, pinned, native) {
  const rows = [];
  for (const path of paths) {
    for (const [method, suffix, headers = {}] of probes) {
      if (preflight && method !== "OPTIONS") continue;
      const r = await send(port, path + suffix, { headers, method });
      const allowed = ["GET", "HEAD", "OPTIONS"].includes(method);
      const status = !allowed ? 405 : !enabled ? 404 : method === "OPTIONS" ? 204 : 200;
      assert.equal(r.status, status, method + " " + path);
      assert.equal(r.headers["x-mso-native-handler"], native ? "oauth_discovery" : undefined);
      assert.equal(r.headers["x-content-type-options"], "nosniff");
      assert.equal(r.headers["access-control-allow-origin"], enabled && allowed ? "*" : undefined);
      assert.equal(r.headers["cache-control"], status === 200 || method === "TRACE" ? "no-store" : undefined);
      assert.equal(r.headers["set-cookie"], undefined);
      if (method === "TRACE") {
        assert.equal(r.headers.allow, undefined);
        assert.equal(r.body, "");
      } else if (!allowed) {
        assert.equal(r.headers.allow, "GET, HEAD, OPTIONS");
        assert.equal(r.body, '{"error":"Method Not Allowed"}');
      } else if (method === "HEAD" || status === 204) assert.equal(r.body, "");
      else if (status === 404) assert.equal(r.body, "Not Found");
      else {
        const proto = headers["X-Forwarded-Proto"]?.toLowerCase().startsWith("https") ? "https" : "http";
        const expected = pinned || new URL(proto + "://" + (headers.Host ?? "mso.example.com")).origin;
        const doc = JSON.parse(r.body);
        if (path === paths[0]) assert.equal(doc.issuer, expected);
        else assert.equal(doc.resource, expected + "/mcp");
        assert.deepEqual(doc.scopes_supported, ["read", "write", "exec", "offline_access"]);
      }
      rows.push({ path, method, suffix, status, body: r.body,
        headers: Object.fromEntries(fields.map(k => [k, r.headers[k] ?? null])) });
      if (!native) counts[method] = (counts[method] ?? 0) + 1;
    }
  }
  return rows;
}

for (const [name, settings, enabled, pinned] of scenarios) {
  const fixture = shadowHome({ OS_MCP_ENABLED: "1", ...settings });
  try {
    const bun = await fixture.start(true);
    const expected = await collect(bun.port, enabled, pinned, false);
    await fixture.stop(bun.child);
    if (!baseline) {
      const rust = await fixture.start(false, { MSO_BUN_ORIGIN: "http://127.0.0.1:" + bun.port });
      assert.notEqual(rust.port, bun.port);
      const actual = await collect(rust.port, enabled, pinned, true);
      assert.deepEqual(actual, expected, name);
      for (const path of [paths[0] + "/extra", paths[2] + "/other", "/oauth/token"]) {
        const extra = await send(rust.port, path);
        assert.equal(extra.status, 404);
        assert.equal(JSON.parse(extra.body).error, "not_ported");
      }
    }
  } finally {
    await fixture.close();
  }
}
// Compare the public rejection on unclaimed and reserved viewer hosts.
// Never invoke a managed upstream. Test that boundary only on isolated Rust.
async function reserved(port, native) {
  const rows = [];
  for (const Host of ["unused.mso.example.com", "viewer.example.test"]) {
    for (const path of paths) {
      for (const method of ["OPTIONS", "GET"]) {
        if (preflight && method !== "OPTIONS") continue;
        const r = await send(port, path, { method, headers: { Host } });
        assert.equal(r.status, 404);
        assert.equal(r.headers["x-mso-native-handler"], native ? "oauth_discovery" : undefined);
        assert.equal(r.headers["access-control-allow-origin"], undefined);
        rows.push([r.body, ...fields.map(k => r.headers[k])]);
      }
    }
  }
  return rows;
}
const isolated = shadowHome({ OS_MCP_ENABLED: "1", CAMOUFOX_VIEWER_ORIGIN: "https://viewer.example.test",
  NEXT_PUBLIC_MANAGED_APP_HOST_TEMPLATE: "{id}.mso.example.com" });
try {
  const bun = await isolated.start(true);
  const expected = await reserved(bun.port, false);
  counts.reserved = expected.length;
  await isolated.stop(bun.child);
  if (!baseline) {
    const rust = await isolated.start(false, { MSO_BUN_ORIGIN: "http://127.0.0.1:" + bun.port,
      MSO_SURFACE_APPS_JSON: '[{"origin":"https://app.example.test"}]' });
    assert.deepEqual(await reserved(rust.port, true), expected);
    for (const Host of ["hermes.mso.example.com", "app.example.test"]) {
      for (const path of paths) {
        const r = await send(rust.port, path, { method: preflight ? "OPTIONS" : "GET", headers: { Host } });
        assert.equal(r.status, 404);
        assert.equal(r.headers["access-control-allow-origin"], undefined);
      }
    }
  }
} finally {
  await isolated.close();
}
console.log(baseline ? "Bun discovery baseline" : "Native discovery matched with Bun stopped", counts);
