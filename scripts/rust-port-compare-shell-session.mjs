#!/usr/bin/env node
// Differential Bun vs mso-server checks for GET /api/v1/shell-apps/[id]/session.
// Disposable homes only; no real credential, registry or upstream is contacted.
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { shadowHome, signed } from "./lib/rust-port-home.mjs";
import { SECRET, device, send, session } from "./lib/rust-port-shadow.mjs";
import { expectedApp, wire } from "./lib/rust-port-shell-session.mjs";

const APP = { id: "vault", title: "Vault", description: "", origin: "https://vault.test",
  startPath: "/launch/one", renderer: "iframe", presentation: "inline", environment: "production",
  placements: ["shell"], sessionUpstream: "http://127.0.0.1:9131" };
const rows = [APP,
  { ...APP, id: "unicode", origin: "https://unicode.test", startPath: "/one/../tést" },
  { ...APP, id: "array", origin: "https://array.test", sessionUpstream: ["http://localhost:9131"] },
  { ...APP, id: "plain", sessionUpstream: undefined },
  { ...APP, id: "sameport", origin: "https://loop.test", sessionUpstream: "http://127.0.0.1:4005" },
  { ...APP, id: "otherport", origin: "https://other.test", sessionUpstream: "http://127.0.0.1:8123" },
  { ...APP, id: "cockpit", origin: "https://mso.example.com:9443" },
  { ...APP, id: "dot", origin: "https://mso.example.com." },
  { ...APP, id: "dup-a", origin: "https://dup.test" },
  { ...APP, id: "dup-b", origin: "https://dup.test", sessionUpstream: "http://127.0.0.1:9132" },
  { ...APP, id: "invalid", origin: "http://plain.test" }];
const registry = JSON.stringify(rows);
const APPS = Object.fromEntries(rows.map(row => [row.id, expectedApp(row.id, row.origin, row.startPath)]));
const get = id => `/api/v1/shell-apps/${id}/session`;
const OWNER = signed(1), OPERATOR = signed(2), VIEWER = signed(3), REVOKED = signed(4);
const cookie = value => ({ Cookie: "__Host-session=" + value });
const plain = value => ({ Cookie: "session=" + value });
const tests = [
  ["owner JSON", get("vault"), OWNER, 200, "vault"],
  ["owner unicode start", get("unicode"), OWNER, 200, "unicode"],
  ["owner array upstream", get("array"), OWNER, 200, "array"],
  ["owner redirect", get("vault") + "?redirect=1&url=https://evil.test", OWNER, 302, "vault"],
  ["redirect encoded", get("vault") + "?x=1&redirect=%31", OWNER, 302, "vault"],
  ["redirect repeated", get("vault") + "?redirect=1&redirect=0", OWNER, 302, "vault"],
  ["redirect zero", get("vault") + "?redirect=0", OWNER, 200, "vault"],
  ["redirect space", get("vault") + "?redirect=1%20", OWNER, 200, "vault"],
  ["trailing slash", get("vault") + "/", OWNER, 200, "vault"],
  ["percent id", "/api/v1/shell-apps/%76ault/session", OWNER, 200, "vault"],
  ["plain cookie name", get("vault"), plain(session()), 200, "vault"],
  ["HEAD", get("vault"), OWNER, 200, "vault", "HEAD"],
  ["anonymous", get("vault"), {}, 401],
  ["operator", get("vault"), OPERATOR, 401],
  ["viewer", get("vault"), VIEWER, 401],
  ["revoked", get("vault"), REVOKED, 401],
  ["expired", get("vault"), cookie(session({ expires_at: 1 })), 401],
  ["unknown device", get("vault"), cookie(session({ device_id: device(9) })), 401],
  ["old epoch", get("vault"), cookie(session({ cookie_epoch: "old-epoch-00000000" })), 401],
  ["wrong scope", get("vault"), cookie(session({ cookie_scope: "domain:example.com" })), 401],
  ["viewer first", get("vault"), { Cookie: `__Host-session=${session({ device_id: device(3) })}; session=${session()}` }, 401],
  ["owner first", get("vault"), { Cookie: `__Host-session=${session()}; session=${session({ device_id: device(3) })}` }, 200, "vault"],
  ["expired then owner", get("vault"), { Cookie: `__Host-session=${session({ expires_at: 1 })}; session=${session()}` }, 200, "vault"],
  ["bearer only", get("vault"), { Authorization: "Bearer " + session() }, 401],
  ["forged header", get("vault"), { "X-MSO-Native-Authorized": get("vault") }, 401],
  ["missing app", get("missing"), OWNER, 404],
  ["plain app", get("plain"), OWNER, 404],
  ["same port app", get("sameport"), OWNER, 404],
  ["cockpit port app", get("cockpit"), OWNER, 404],
  ["trailing dot host", get("dot"), OWNER, 404],
  ["duplicate host", get("dup-a"), OWNER, 404],
  ["invalid upstream", get("invalid"), OWNER, 404],
  ["malformed path", "/api/v1/shell-apps/%FF/session", {}, 400],
  ["POST owner cookie", get("vault"), OWNER, 405, null, "POST"],
  ["POST session cookie", get("vault"), plain(session()), 405, null, "POST"],
  ["POST cross site", get("vault"), { ...OWNER, "Sec-Fetch-Site": "cross-site" }, 403, null, "POST"],
  ["PUT no cookie", get("vault"), {}, 403, null, "PUT"],
  ["DELETE same origin", get("vault"), { "Sec-Fetch-Site": "same-origin" }, 405, null, "DELETE"],
  ["DELETE origin match", get("vault"), { Origin: "https://mso.example.com:443" }, 405, null, "DELETE"],
  ["OPTIONS", get("vault"), { "Sec-Fetch-Site": "same-origin" }, 405, null, "OPTIONS"],
  ["absolute URI", "http://mso.example.com" + get("vault"), OWNER, 400],
  ["viewer host", get("vault"), { ...OWNER, Host: "camoufox.example.com" }, 404],
];

async function compare(port, test, native, now, base) {
  const [name, target, headers, status, appId, method = "GET"] = test;
  const reply = await send(port, target, { headers, method });
  assert.equal(reply.status, status, name + " status " + reply.status);
  assert.equal(reply.headers["x-mso-native-handler"], native ? "shell_app_session" : undefined, name + " marker");
  if (method === "HEAD") assert.equal(reply.body, "", name + " HEAD body");
  const normalized = wire(reply, appId ? APPS[appId] : null, SECRET, now);
  if (base) assert.equal(normalized, base, name + " differs\n" + normalized + "\n" + base);
  return normalized;
}

async function suite(f, settings, list = tests) {
  const bun = await f.start(true, settings);
  const rust = await f.start(false, { ...settings, MSO_BUN_ORIGIN: "http://127.0.0.1:" + bun.port });
  const now = Date.now(), baseline = [];
  for (const test of list) baseline.push(await compare(bun.port, test, false, now));
  for (const [i, test] of list.entries()) {
    await compare(rust.port, test, true, now, baseline[i]);
  }
  return { bun, rust, now, baseline };
}

async function bunOff(f, settings, suiteResult, list = tests) {
  const { bun, now, baseline } = suiteResult;
  await f.stop(bun.child);
  for (const [i, test] of list.entries()) {
    await compare(suiteResult.rust.port, test, true, now, baseline[i]);
  }
}

async function fallbackCase(settings, target, headers, status, app) {
  const f = shadowHome(settings);
  try {
    const bun = await f.start(true);
    const rust = await f.start(false, { ...settings, MSO_BUN_ORIGIN: "http://127.0.0.1:" + bun.port });
    const now = Date.now();
    const expected = await send(bun.port, target, { headers });
    assert.equal(expected.status, status);
    const base = wire(expected, app, SECRET, now);
    const forwarded = await send(rust.port, target, { headers });
    assert.equal(forwarded.headers["x-mso-native-handler"], undefined);
    assert.equal(wire(forwarded, app, SECRET, now), base);
    await f.stop(bun.child);
    const offline = await send(rust.port, target, { headers });
    assert.equal(offline.status, 502);
    assert.equal(offline.headers["x-mso-native-handler"], undefined);
  } finally { await f.close(); }
}

const fallbackTests = [
  ["invalid signature", get("vault"), plain("a.b"), 401],
  ["forged signature", get("vault"), cookie(session({}, SECRET + "-other")), 401],
  ["unverified before owner", get("vault"), { Cookie: `__Host-session=junk.junk; session=${session()}` }, 200, APPS.vault],
];
for (const [, target, headers, status, app] of fallbackTests) {
  await fallbackCase({ MSO_SURFACE_APPS_JSON: registry }, target, headers, status, app);
}

const override = shadowHome({ MSO_SURFACE_APPS_JSON: registry });
try {
  const result = await suite(override, {});
  await bunOff(override, {}, result);
  console.log("override registry matched", tests.length, "cases with Bun running and stopped");
} finally { await override.close(); }

for (const [name, prepare] of [
  ["file registry", f => writeFileSync(join(f, ".mso/surface-apps.json"), registry)],
  ["custom file", f => {
    writeFileSync(join(f, "custom-apps.json"), registry);
    return { MSO_SURFACE_APPS_FILE: "~/custom-apps.json" };
  }],
  ["missing file", () => undefined],
  ["broken file", f => writeFileSync(join(f, ".mso/surface-apps.json"), "{bad")],
  ["oversize file", f => writeFileSync(join(f, ".mso/surface-apps.json"), " ".repeat(16_385))],
  ["directory file", f => mkdirSync(join(f, ".mso/surface-apps.json"))],
  ["symlinked file", f => {
    writeFileSync(join(f, ".mso/real-apps.json"), registry);
    symlinkSync("real-apps.json", join(f, ".mso/surface-apps.json"));
  }],
]) {
  const f = shadowHome();
  try {
    let runtime = {};
    const result = prepare(f.home);
    if (result && typeof result === "object") runtime = result;
    if (name === "oversize file" || name === "directory file" || name === "missing file" || name === "broken file") {
      const bun = await f.start(true);
      const rust = await f.start(false, { MSO_BUN_ORIGIN: "http://127.0.0.1:" + bun.port });
      const now = Date.now();
      const base = await compare(bun.port, ["bad registry", get("vault"), OWNER, 404], false, now);
      await compare(rust.port, ["bad registry", get("vault"), OWNER, 404], true, now, base);
      await f.stop(bun.child);
      await compare(rust.port, ["bad registry", get("vault"), OWNER, 404], true, now, base);
    } else if (name === "symlinked file") {
      const bun = await f.start(true);
      const rust = await f.start(false, { MSO_BUN_ORIGIN: "http://127.0.0.1:" + bun.port });
      const now = Date.now();
      const target = get("vault");
      const base = wire(await send(bun.port, target, { headers: OWNER }), APPS.vault, SECRET, now);
      const forwarded = await send(rust.port, target, { headers: OWNER });
      assert.equal(forwarded.status, 200);
      assert.equal(forwarded.headers["x-mso-native-handler"], undefined);
      assert.equal(wire(forwarded, APPS.vault, SECRET, now), base);
      await f.stop(bun.child);
      const offline = await send(rust.port, target, { headers: OWNER });
      assert.equal(offline.status, 502);
      assert.equal(offline.headers["x-mso-native-handler"], undefined);
    } else {
      const result = await suite(f, runtime, [["file owner", get("vault"), OWNER, 200, "vault"]]);
      await bunOff(f, runtime, result, [["file owner", get("vault"), OWNER, 200, "vault"]]);
    }
    console.log("registry variant matched:", name);
  } finally { await f.close(); }
}

for (const [name, env] of [["demo", { NEXT_PUBLIC_OS_DEMO: "1", MSO_SURFACE_APPS_JSON: registry }],
  ["oversize env", { MSO_SURFACE_APPS_JSON: " ".repeat(16_385) }],
  ["empty env", { MSO_SURFACE_APPS_JSON: "" }],
  ["other cockpit port", { PORT: "9131", MSO_SURFACE_APPS_JSON: registry }]]) {
  const f = shadowHome(env);
  try {
    const list = name === "other cockpit port"
      ? [["same port filtered", get("vault"), OWNER, 404], ["other app", get("otherport"), OWNER, 200, "otherport"]]
      : [["demo owner", get("vault"), OWNER, 404], ["demo viewer", get("vault"), VIEWER, 404]];
    const result = await suite(f, env, list);
    await bunOff(f, env, result, list);
    console.log("environment variant matched:", name);
  } finally { await f.close(); }
}
console.log("shell app session differential checks passed");
