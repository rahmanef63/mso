import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { localReadProxy } from "../tooling/backend-proxy.mjs";

test("no backend configured means no proxy", () => {
  assert.equal(localReadProxy(undefined), undefined);
});

test("only explicit loopback origins are accepted", () => {
  const routes = localReadProxy("http://127.0.0.1:4005")!;
  for (const origin of ["http://127.0.0.1:4005", "https://localhost:4005", "http://[::1]:4005"]) {
    const proxy = localReadProxy(origin)!;
    assert.deepEqual(Object.keys(proxy).sort(), Object.keys(routes).sort());
  }
  for (const origin of ["https://mso.example.com", "http://localhost.evil.test", "http://user:pass@localhost:4005",
    "http://localhost/path", "http://localhost/?x=1", "file:///etc/passwd", "http://localhost/#fragment"]) {
    assert.throws(() => localReadProxy(origin));
  }
});

test("proxy allowlist matches exact Increments 1-5 paths, not siblings or exec", () => {
  const proxy = localReadProxy("http://localhost:4005");
  assert.ok(proxy);
  const patterns = Object.keys(proxy).map((p) => new RegExp(p));
  for (const path of [
    "/api/auth/me", "/api/auth/login", "/api/auth/logout", "/api/auth/devices", "/api/auth/account",
    "/api/auth/account/icon?size=192", "/api/auth/password",
    "/api/assistant", "/api/changelog", "/api/config", "/api/health", "/api/memory", "/api/models", "/api/prefs",
    "/api/skills", "/api/status", "/api/threads",
    "/api/oauth/openai",
    "/api/v1/a2a", "/api/v1/agent-groups", "/api/v1/agent-profiles", "/api/v1/agent-sessions", "/api/v1/agent-vault",
    "/api/v1/app-catalog", "/api/v1/camoufox/service", "/api/v1/camoufox/session", "/api/v1/channels",
    "/api/v1/desktop/containers", "/api/v1/desktop/lifecycle", "/api/v1/desktop/screenshot?container=c1",
    "/api/v1/features", "/api/v1/features/clock/asset/icon.png",
    "/api/v1/infra/providers", "/api/v1/integrations", "/api/v1/managed-apps",
    "/api/v1/managed-apps/hermes", "/api/v1/managed-apps/hermes/preflight", "/api/v1/managed-apps/probe",
    "/api/v1/memory-graph", "/api/v1/organization", "/api/v1/project-mcp",
    "/api/v1/shell-apps", "/api/v1/shell-apps/hermes/domain", "/api/v1/shell-apps/hermes/session",
    "/api/v1/stock/search?q=cats", "/api/v1/workflows",
    "/api/v1/sys/ai-usage", "/api/v1/sys/ai-usage?refresh=1", "/api/v1/sys/audit", "/api/v1/sys/stats", "/api/v1/sys/processes", "/api/v1/sys/services", "/api/v1/sys/services/logs?unit=mso.service", "/api/v1/sys/packages", "/api/v1/sys/update",
    "/api/v1/fs/copy", "/api/v1/fs/list?path=~", "/api/v1/fs/move", "/api/v1/fs/raw?path=~/a.png",
    "/api/v1/fs/read?path=~/a", "/api/v1/fs/search?q=x", "/api/v1/fs/upload", "/api/v1/fs/usage", "/api/v1/fs/write", "/api/v1/fs/mkdir", "/api/v1/fs/delete", "/api/v1/fs/zip",
    "/api/v1/term/open", "/api/v1/term/stream?id=t1", "/api/v1/term/input", "/api/v1/term/resize", "/api/v1/term/close",
    "/api/v1/apps", "/api/v1/flows", "/api/v1/jev", "/api/v1/projects/candidates",
    "/api/v1/sys/slice-resources", "/api/v1/workflow-embeds", "/api/sw",
    "/api/integrations/google/callback", "/api/integrations/google/start",
    "/api/v1/channels/discord/11111111-1111-1111-1111-111111111111",
    "/api/v1/channels/telegram/11111111-1111-1111-1111-111111111111",
    "/api/v1/workflows/webhook/graph/hook", "/api/v1/temp-share/share-1",
  ]) {
    assert.equal(patterns.some((p) => p.test(path)), true, path);
  }
  for (const path of [
    "/api/auth/me/secret", "/api/health/debug", "/api/config/extra", "/api/oauth", "/api/v1/exec/run", "/api/v1/editor/exec",
    "/api/v1/sys/services/logs/extra", "/api/v1/workflows/extra", "/api/internal/socket-policy",
  ]) {
    assert.equal(patterns.some((p) => p.test(path)), false, path);
  }
});

test("Universal Preview forwards reads and same-origin job cancellation only", () => {
  const proxy = localReadProxy("http://127.0.0.1:4005")!;
  function status(url: string, method: string, site = "same-origin") {
    const key = Object.keys(proxy).find(pattern => new RegExp(pattern).test(url));
    if (!key) return 404;
    let result = 200;
    proxy[key].bypass({ method, url, headers: { "sec-fetch-site": site } },
      { writeHead: (code: number) => { result = code; }, end: () => {} });
    return result;
  }
  const base = "/api/v1/artcraft";
  for (const suffix of ["/preview?path=x", "/preview/artifact?file=x", "/jobs/abc"]) {
    assert.equal(status(base + suffix, "GET"), 200);
    assert.equal(status(base + suffix, "POST"), 405);
  }
  assert.equal(status(base + "/jobs/abc", "DELETE"), 200);
  assert.equal(status(base + "/jobs/abc", "DELETE", "cross-site"), 403);
  for (const suffix of ["", "/install", "/jobs", "/jobs/", "/jobs/a/b", "/preview/other"]) {
    assert.equal(status(base + suffix, "GET"), 404);
  }
});

test("every allowlisted path is also in the Rust policy table (proxy parity)", () => {
  // The full cross-table check is scripts/check-proxy-parity.mjs; this guards the local
  // file so a dev-proxy edit cannot silently widen the cockpit surface on its own.
  const rust = readFileSync(new URL("../../../rust-shell/crates/mso-shell-core/src/proxy.rs", import.meta.url), "utf8");
  const source = readFileSync(new URL("../tooling/backend-proxy.mjs", import.meta.url), "utf8");
  const devPaths = [...source.matchAll(/^\s*"(\/api[^"]*)"\s*:\s*\[/gm)].map((m) => m[1]);
  assert.ok(devPaths.length > 0);
  for (const path of devPaths) {
    assert.ok(rust.includes(`path: "${path}"`), `missing from rust proxy.rs: ${path}`);
  }
});

test("route families are declared as prefixes in the Rust policy table", () => {
  const rust = readFileSync(new URL("../../../rust-shell/crates/mso-shell-core/src/proxy.rs", import.meta.url), "utf8");
  const source = readFileSync(new URL("../tooling/backend-proxy.mjs", import.meta.url), "utf8");
  const families = [...source.matchAll(/^\s*"(\/api[^"]*\/)"\s*:\s*\[/gm)].map((m) => m[1]);
  assert.deepEqual(families.sort(), [
    "/api/oauth/",
    "/api/v1/artcraft/jobs/",
    "/api/v1/channels/discord/",
    "/api/v1/channels/telegram/",
    "/api/v1/features/",
    "/api/v1/managed-apps/",
    "/api/v1/shell-apps/",
    "/api/v1/temp-share/",
    "/api/v1/workflows/webhook/",
  ]);
  for (const family of families) {
    assert.match(
      rust,
      new RegExp(`path: "${family.replace(/[/\\]/g, "\\$&")}", prefix: true`),
      `family must be prefix: true in rust proxy.rs: ${family}`,
    );
  }
});

test("route methods and CSRF depth-2 are enforced before proxying", () => {
  const proxy = localReadProxy("http://localhost:4005")!;
  const makeRes = () => {
    const rec = { status: 0, ended: false };
    return { rec, res: { writeHead: (s: number) => { rec.status = s; }, end: () => { rec.ended = true; } } };
  };

  const uploadRoute = proxy["^/api/v1/fs/upload(?:\\?|$)"];
  assert.equal(uploadRoute.changeOrigin, false);
  const r1 = makeRes();
  assert.equal(uploadRoute.bypass({ method: "GET", headers: {} }, r1.res), false);
  assert.equal(r1.rec.status, 405);
  const r2 = makeRes();
  assert.equal(uploadRoute.bypass({ method: "POST", headers: { "sec-fetch-site": "cross-site" } }, r2.res), false);
  assert.equal(r2.rec.status, 403);
  const r3 = makeRes();
  assert.equal(uploadRoute.bypass({ method: "POST", headers: { "sec-fetch-site": "same-origin" } }, r3.res), undefined);

  const hook = proxy["^/api/v1/workflows/webhook/"];
  const inbound = makeRes();
  assert.equal(hook.bypass({ method: "POST", url: "/api/v1/workflows/webhook/graph/hook", headers: { "sec-fetch-site": "cross-site" } }, inbound.res), undefined);
  const discord = proxy["^/api/v1/channels/discord/"];
  const channel = makeRes();
  assert.equal(discord.bypass({ method: "POST", url: "/api/v1/channels/discord/11111111-1111-1111-1111-111111111111", headers: { "sec-fetch-site": "cross-site" } }, channel.res), undefined);
});

test("fs/zip is a GET like app/api/v1/fs/zip/route.ts and memory accepts DELETE", () => {
  const proxy = localReadProxy("http://localhost:4005")!;
  const makeRes = () => {
    const rec = { status: 0, allow: "" };
    return {
      rec,
      res: {
        writeHead: (s: number, headers: Record<string, string>) => { rec.status = s; rec.allow = headers.Allow; },
        end: () => {},
      },
    };
  };

  const zip = proxy["^/api/v1/fs/zip(?:\\?|$)"];
  const zipPost = makeRes();
  assert.equal(zip.bypass({ method: "POST", headers: {} }, zipPost.res), false);
  assert.equal(zipPost.rec.status, 405);
  assert.equal(zipPost.rec.allow, "GET");
  assert.equal(zip.bypass({ method: "GET", headers: {} }, makeRes().res), undefined);

  const memory = proxy["^/api/memory(?:\\?|$)"];
  const memoryDelete = makeRes();
  assert.equal(
    memory.bypass({ method: "DELETE", headers: { "sec-fetch-site": "same-origin" }, cookie: "session=abc" }, memoryDelete.res),
    undefined,
  );
  const memoryPatch = makeRes();
  assert.equal(memory.bypass({ method: "PATCH", headers: {} }, memoryPatch.res), false);
  assert.equal(memoryPatch.rec.allow, "GET, POST, DELETE");
});

test("exact dev routes beat the families that contain them", () => {
  const proxy = localReadProxy("http://localhost:4005")!;
  // Vite picks the first matching pattern, so insertion order is the policy order.
  const keys = Object.keys(proxy);
  const discover = keys.indexOf("^/api/v1/managed-apps/discover(?:\\?|$)");
  const family = keys.indexOf("^/api/v1/managed-apps/");
  assert.ok(discover >= 0 && family >= 0);
  assert.ok(discover < family, "exact route must precede its family");
  assert.ok(keys.indexOf("^/api/v1/managed-apps/tunnels(?:\\?|$)") < family);
  assert.ok(keys.indexOf("^/api/v1/managed-apps/probe(?:\\?|$)") < family);
  assert.ok(keys.indexOf("^/api/v1/features(?:\\?|$)") < keys.indexOf("^/api/v1/features/"));
});

test("the checked-in dev allowlist file is the module the tests read", () => {
  assert.ok(existsSync(new URL("../tooling/backend-proxy.mjs", import.meta.url)));
});
