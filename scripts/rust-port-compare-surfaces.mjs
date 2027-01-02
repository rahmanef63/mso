#!/usr/bin/env node
// Only synthetic owner registry snapshots. No POST is sent to Bun.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { checkReads, snapshot } from "./lib/rust-port-read-check.mjs";
import { shadowHome, signed } from "./lib/rust-port-home.mjs";
import { device, send, session } from "./lib/rust-port-shadow.mjs";

const owner = signed(1), viewer = signed(3);
const paths = [["/api/v1/workflow-embeds", "workflow_embeds"], ["/api/v1/shell-apps", "shell_apps"]];
const app = (id, extra = {}) => ({
  id, title: " Tool " + id + " ", description: " Example ", origin: "https://EXAMPLE.TEST:443",
  startPath: "/launch/space here", renderer: "iframe", presentation: "inline",
  environment: "preview", placements: ["shell", "workflows"], ...extra,
});
const manifest = { schema: "urn:mso:connected-app:v1", schemaVersion: 1, id: "sample",
  title: " Connected ", description: " Test ", publisher: " QA ", version: "1.2.3-beta.2+build", presentation: "tab" };
const rows = [
  app("invalid", { sandbox: "allow-top-navigation" }), app("invalid", { project: "  " }),
  app("one", { sandbox: "", externalAuthPath: "/login?test=1", reason: "Reviewed", manifest }),
  app("one", { title: "duplicate" }), app("same", { origin: "https://mso.example.com" }),
  app("cookie", { origin: "https://mso.example.com.:4010" }),
  app("alt", { origin: "https://alt.example.test" }),
  app("tab", { placements: ["shell"], renderer: "remote", origin: "http://plain.test:80" }),
  app("session", { placements: ["shell"], sessionUpstream: "http://[::1]:8123" }),
  app("secret", { sessionUpstream: "http://127.0.0.1:8123" }),
  app("hidden", { placements: ["mcp-page"] }), app("outside", { startPath: "//example.test" }),
  app("first", { environment: "unknown", manifest: { ...manifest, id: "first" } }),
  app("first", { manifest: { ...manifest, extra: 1 } }),
  app("broken", { manifest: { ...manifest, version: "1.0.0-03" } }),
  app("emoji", { title: "🧪".repeat(120), sandbox: " allow-forms  allow-modals " }),
  app("capped"),
];
const registry = JSON.stringify(rows, null, 2) + "\n";
const n8n = { N8N_PUBLIC_URL: "https://editor.test/start", OS_MCP_UI_ORIGIN: "https://alt.example.test/path" };
const file = home => join(home, ".mso/surface-apps.json");
const variants = [
  ["large override", { MSO_SURFACE_APPS_JSON: " ".repeat(16_385) }],
  ["boundary", {}, "[]".padEnd(16_384)],
  ["nulls", {}, JSON.stringify([null, 7, [], app("array", { placements: ["shell"], sessionUpstream: ["http://localhost:4009"] }),
    app("dupe", { placements: ["shell", "shell"], renderer: "remote", origin: "http://plain.test" }),
    app("wrong", { placements: ["shell"], sessionUpstream: "http://other.test:4911" }),
    app("creds", { origin: "https://user:pass@example.test" }),
    app("page", { placements: ["mcp-page"], title: "N8n" })])],
  ["mixed", n8n, registry],
  ["absent", {}, "[]"],
  ["broken", {}, "{bad"],
  ["directory", {}, null],
  ["link", {}, null],
  ["oversize", {}, " ".repeat(16_385)],
  ["empty override", { ...n8n, MSO_SURFACE_APPS_JSON: "" }, ""],
  ["override", { ...n8n, MSO_SURFACE_APPS_JSON: JSON.stringify([
    app("custom", { title: " N8N ", placements: ["shell"] }), app("bare", { placements: undefined }),
    app("blocked", { externalAuthPath: "//evil.test" }), app("long", { title: "🧪".repeat(121) }),
    app("bad", { origin: "https://user@example.test" }), app("trimmed", { id: " trimmed ", manifest }),
  ]) }],
  ["custom", { MSO_SURFACE_APPS_FILE: "~/.mso/other.json", N8N_PUBLIC_URL: "https://editor.test/a/../b" },
    JSON.stringify([app("dot", { startPath: "/one/../tést", externalAuthPath: "/token?x=2" })])],
  ["demo", { NEXT_PUBLIC_OS_DEMO: "1" }, registry],
];
for (const [path, marker] of paths) {
  for (const [kind, env, source = env.MSO_SURFACE_APPS_JSON] of variants) {
    await checkReads(marker, env, home => {
      const demo = kind === "demo", success = demo ? 401 : source === null || kind === "oversize" ? 503 : 200;
      const target = file(home);
      if (kind === "link") symlinkSync("auth-devices.json", target);
      else if (kind === "directory") mkdirSync(target);
      else if (kind === "custom") writeFileSync(join(home, ".mso/other.json"), source);
      else if (kind !== "absent") writeFileSync(target, env.MSO_SURFACE_APPS_JSON === undefined ? source : registry);
      const cases = [[path, owner, success], [path + "/?view=test", owner, success, "HEAD"],
        [path, {}, 401, "GET", "unauthorized"], [path, viewer, demo ? 401 : 403, "GET", demo ? "unauthorized" : "owner_required"]];
      if (kind === "mixed") cases.push(
        [path, signed(2), 403], [path, signed(4), 401], [path, signed(9), 401],
        [path, { Cookie: "session=" + session({ expires_at: 1 }) }, 401],
        [path, { Cookie: "session=" + session({ cookie_epoch: "old-epoch-00000000" }) }, 401],
        [path, { Cookie: "session=" + session() + "; " + viewer.Cookie }, 403],
        [path, { Cookie: "__Host-session=broken; session=" + session() }, 200],
        [path + "/?project=other", { ...owner, Origin: "https://elsewhere.test", "Sec-Fetch-Site": "cross-site",
          "X-Forwarded-Host": "elsewhere.test", "X-Forwarded-Proto": "HTTPS, http" }, 200],
        [path, { ...owner, Host: "camoufox.example.com" }, 404], [path, {}, 401, "HEAD"],
        [path, {}, 405, "TRACE"], ["http://mso.example.com" + path, owner, 400], [path, {}, 405, "OPTIONS"], [path, owner, 405, "DELETE"],
        [path, { "Sec-Fetch-Site": "cross-site" }, 403, "PATCH"]);
      return { cases, unported: kind === "mixed" ? [[path, "POST"], [path + "/", "POST"], [path + "/extra", "GET"]] : [],
        afterProbe(r) {
          if (r.status !== 200 || !r.body) return;
          const text = Buffer.from(r.body, "base64").toString();
          const body = JSON.parse(text);
          assert.equal(body.revision, createHash("sha256").update(source).digest("hex"));
          assert.equal(body.configurable, env.MSO_SURFACE_APPS_JSON === undefined);
          assert.doesNotMatch(text, /8123|sessionUpstream|capped|allow-top-navigation/);
          if (kind === "mixed") {
            const byId = id => body.apps.find(item => item.id === id);
            assert.equal(byId("cookie").blocked, true);
            assert.equal(byId("cookie").url, undefined);
            if (marker === "shell_apps") {
              assert.equal(byId("session").msoSession, true);
              assert.equal(byId("first").manifest.id, "first");
              assert.equal(byId("broken").manifest, undefined);
              assert.equal(byId("same").blocked, true);
            } else {
              assert.equal(byId("same").renderer, "remote");
              assert.equal(byId("n8n").url, "https://editor.test/start");
              assert.equal(byId("one").sandbox, "");
            }
          }
        } };
    });
  }
}

// Exercise the same live role and file changes on each process. The trap
// also catches attempts to proxy an uncertain generation.
if (!process.argv.includes("--baseline")) {
  const f = shadowHome({ BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" });
  let hits = 0;
  const trap = createServer((_, res) => { hits++; res.end(); });
  const store = join(f.home, ".mso/auth-devices.json");
  const original = readFileSync(store, "utf8");
  // Exercise transfer metadata against the same live session transitions.
  const transfer = "/api/v1/integrations/transfer";
  const settings = [...paths, [transfer, "integration_transfer"]];
  const check = async (port, requests, native) => {
    const before = snapshot(f.home), replies = [];
    for (const [headers, status] of requests) {
      for (const [target, marker] of settings) {
        const r = await send(port, target, { headers });
        assert.equal(r.status, target === transfer && status === 401 ? 403 : status);
        assert.equal(r.headers["x-mso-native-handler"], native && status !== 502 ? marker : undefined);
        assert.equal(r.headers["set-cookie"], undefined);
        if (status === 502) assert.equal(r.body, "");
        replies.push([r.status, r.body, r.headers["cache-control"], r.headers["content-type"]]);
      }
    }
    assert.deepEqual(snapshot(f.home), before);
    return replies;
  };
  async function transitions(port, native) {
    const rows = JSON.parse(original), row = rows.approved[device(1)], replies = [];
    for (const [role, status] of [["owner", 200], ["viewer", 403], ["other", 403], [undefined, 200], ["owner", 401]]) {
      row.role = role;
      if (status === 401) row.sessionsRevokedAt = Date.now() + 10000;
      writeFileSync(store, JSON.stringify(rows));
      replies.push(...await check(port, [[owner, status]], native));
    }
    writeFileSync(store, original);
    writeFileSync(file(f.home) + ".next", registry);
    renameSync(file(f.home) + ".next", file(f.home));
    replies.push(...await check(port, [[owner, 200]], native));
    assert.notEqual(replies[0][1], replies.at(-settings.length)[1]);
    assert.deepEqual(replies[settings.length - 1], replies.at(-1));
    return replies;
  }
  try {
    writeFileSync(file(f.home), "[]");
    const bun = await f.start(true);
    const expected = await transitions(bun.port, false);
    await f.stop(bun.child);
    writeFileSync(file(f.home), "[]");
    await new Promise(resolve => trap.listen(0, "127.0.0.1", resolve));
    const rust = await f.start(false, { MSO_BUN_ORIGIN: "http://127.0.0.1:" + trap.address().port,
      NEXT_PUBLIC_MANAGED_APP_HOST_TEMPLATE: "{id}.apps.example.test" });
    assert.deepEqual(await transitions(rust.port, true), expected);
    const denied = await check(rust.port, [
      [{ ...owner, Host: "hermes.apps.example.test" }, 502], [{ ...owner, Host: "alternate.test" }, 502],
      [{ Cookie: "session=" + session({}, "different-fixture-secret".repeat(2)) }, 502],
    ], true);
    for (const data of ["{", "{}"]) {
      writeFileSync(store, data);
      denied.push(...await check(rust.port, [[owner, 502]], true));
    }
    renameSync(store, store + ".saved");
    denied.push(...await check(rust.port, [[owner, 502]], true));
    symlinkSync(store + ".saved", store);
    denied.push(...await check(rust.port, [[owner, 502]], true));
    assert.equal(hits, 0);
    console.log("Live transitions matched", expected.length, { refusals: denied.length, hits });
  } finally { trap.close(); await f.close(); }
}
