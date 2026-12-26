// Narrow Bun upstream for the Rust matrix. Only production auth handlers decide
// whether a session or a native metrics request is allowed.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { configuredSessionCookieScope } from "../../lib/auth/session-cookie.ts";
import { approveDevice, currentSessionPolicy, revokeDevice } from "../../lib/auth/device-store.ts";
import { verifyAuth } from "../../lib/agent/server.ts";
import { readSessionCookiesFromStore, registerSessionCookieReader } from "../../lib/auth/require-session.ts";
import { cookies, runWithRequestHeaders } from "../../lib/http/request-headers.ts";
import { dispatchMsoRequest } from "../../lib/http/router.ts";
import { createMatrixData } from "../../frontend/svelte/tests/_os-matrix-servers.mjs";

const home = os.homedir();
assert.ok(path.basename(home).startsWith("mso-matrix-auth-") && !existsSync(path.join(home, ".mso")));
assert.equal(process.env.OS_DEVICE_STORE, path.join(home, ".mso", "auth-devices.json"));
const { MATRIX_OWNER, MATRIX_VIEWER } = process.env;
assert.ok(MATRIX_OWNER && MATRIX_VIEWER && MATRIX_OWNER !== MATRIX_VIEWER);
registerSessionCookieReader(async () => readSessionCookiesFromStore(await cookies()));
// Bootstrap only the initial owner, just as the device CLI does. Both
// principals still have to obtain their own cookies via the login route.
await approveDevice(MATRIX_OWNER, "Matrix Owner", "owner");
// Initialize the production session policy before the native reader opens it.
await currentSessionPolicy(configuredSessionCookieScope());

const { listDir, stats, aiUsage } = createMatrixData();
const allowed = new Set(["GET /api/auth/me", "POST /api/auth/login", "GET /api/auth/devices",
  "GET /api/auth/account", "GET /api/prefs"]);
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(req) {
    const url = new URL(req.url);
    const route = req.method + " " + url.pathname;
    if (route === "POST /api/auth/devices") {
      // No device teardown or host operations are reachable through the fixture.
      const body = await req.clone().json();
      if (body.action !== "approve" || body.role !== "viewer" || body.deviceId !== MATRIX_VIEWER) {
        return new Response(null, { status: 403 });
      }
      return dispatchMsoRequest(req);
    }
    if (allowed.has(route)) {
      const res = await dispatchMsoRequest(req);
      if (req.headers.get("x-mso-native-route") === "/api/v1/sys/stats") {
        console.log("PROBE " + res.status);
      }
      return res;
    }
    // Preserve the real per-route auth gate for synthetic application data.
    if (!await runWithRequestHeaders(req.headers, () => verifyAuth(req))) {
      return Response.json({ error: "unauthorized" }, { status: 401 });
    }
    if (route === "GET /api/v1/sys/ai-usage") return Response.json(aiUsage);
    if (route === "GET /api/v1/fs/list") {
      const listing = listDir(url.searchParams.get("path") ?? "~");
      if (listing) return Response.json(listing);
    }
    // On Linux fail closed if the native metrics path is ever lost.
    if (process.platform !== "linux" && route === "GET /api/v1/sys/stats") return Response.json(stats);
    return new Response(null, { status: 404 });
  },
});
console.log("READY http://127.0.0.1:" + server.port);

// The parent controls this pipe. Use only the temporary store, since the
// production revoke endpoint also performs host-wide browser teardown.
for await (const command of console) {
  if (command === "revoke-viewer") {
    await revokeDevice(MATRIX_VIEWER);
    console.log("REVOKED");
  }
}
await server.stop(true);
