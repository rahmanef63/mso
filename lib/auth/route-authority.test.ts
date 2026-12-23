import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { DeviceRole } from "./roles";

// Behavioural proof of the default-deny contract over the whole router: every
// app/**/route.ts method runs through proxy.ts and its real handler, once without a
// session and once per delegated role. Whatever answers anything but 401/403 must be
// listed here on purpose. Tightening a route never fails this test; exposing one does.
const PUBLIC = [
  "GET /api/health", "GET /api/sw", "GET /api/auth/me", "GET /api/auth/account/icon", "POST /api/auth/login",
  "GET /api/integrations/setup", "GET /api/integrations/google/callback",
  // The same shape for MCP sign-in. The metadata document describes MSO to an authorization server and holds no secret.
  "GET /api/integrations/mcp/callback", "GET /api/integrations/mcp/client-metadata",
  "GET /integrations", "GET /integrations/manager", "GET /integrations/embed",
  // Consent page, discovery and bearer/PKCE endpoints: each verifies its own credential.
  "GET /oauth/authorize", "POST /oauth/authorize", "POST /oauth/register", "POST /oauth/token",
  "GET /.well-known/oauth-authorization-server", "GET /.well-known/oauth-protected-resource",
  "GET /.well-known/oauth-protected-resource/mcp",
  "GET /.well-known/agent-card.json", "GET /mcp", "DELETE /mcp", "GET /a2a/v1", "POST /a2a/v1",
  // Closed to a caller that cannot name an existing resource or present its secret (404).
  "POST /api/internal/socket-policy", "GET /api/v1/shell-apps/[id]/session",
  "POST /api/v1/channels/discord/[id]", "POST /api/v1/channels/telegram/[id]",
  ...["GET", "POST", "PUT", "PATCH", "DELETE"].flatMap((method) => [
    `${method} /api/v1/workflows/webhook/[...hook]`, `${method} /api/v1/managed-apps/[id]/proxy/[[...path]]`,
  ]),
];
const VIEWER = [
  "GET /api/auth/account", "GET /api/changelog", "GET /api/prefs", "GET /api/status",
  "GET /api/v1/apps", "GET /api/v1/features", "GET /api/v1/features/[id]/asset/[...path]",
  "GET /api/v1/artcraft", "GET /api/v1/artcraft/capabilities", "GET /api/v1/artcraft/jobs",
  "GET /api/v1/artcraft/jobs/[id]", "GET /api/v1/artcraft/preview", "GET /api/v1/artcraft/preview/artifact",
  "GET /api/v1/fs/list", "GET /api/v1/fs/raw", "GET /api/v1/fs/read", "GET /api/v1/fs/search",
  "GET /api/v1/fs/usage", "GET /api/v1/fs/zip", "GET /api/v1/organization", "GET /api/v1/projects/candidates",
  "GET /api/v1/stock/search", "GET /api/v1/sys/packages", "GET /api/v1/sys/processes",
  "GET /api/v1/sys/services", "GET /api/v1/sys/stats", "GET /api/v1/temp-share/[id]", "GET /api/v1/workflows",
];
const OPERATOR = [
  "DELETE /api/v1/artcraft/jobs/[id]", "POST /api/v1/artcraft/jobs",
  "GET /api/v1/camoufox/service", "POST /api/v1/camoufox/service", "GET /api/v1/camoufox/session",
  "GET /api/v1/desktop/containers", "GET /api/v1/desktop/screenshot", "POST /api/v1/desktop/lifecycle",
  "GET /api/v1/managed-apps", "GET /api/v1/managed-apps/[id]", "POST /api/v1/managed-apps/[id]",
  "GET /api/v1/managed-apps/[id]/backups", "GET /api/v1/managed-apps/[id]/jobs",
  "GET /api/v1/managed-apps/[id]/jobs/[jobId]", "GET /api/v1/managed-apps/[id]/logs",
  "GET /api/v1/managed-apps/[id]/preflight", "GET /api/v1/managed-apps/[id]/session",
  "POST /api/v1/organization", "GET /api/v1/sys/services/logs", "POST /api/v1/sys/services", "POST /api/v1/workflows",
];

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
const SECRET = "s".repeat(48);
const cookies: Partial<Record<DeviceRole, string>> = {};
let dir: string;
let router: typeof import("@/lib/http/router");

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mso-route-authority-"));
  // No PATH and a private HOME: a handler that forgets its gate cannot reach this host.
  for (const [name, value] of Object.entries({
    HOME: dir, PATH: "/nonexistent", OS_SESSION_SECRET: SECRET, OS_LOGIN_PASSWORD: "fixture-password",
    OS_MCP_ENABLED: "1", OS_DEVICE_STORE: path.join(dir, "devices.json"), OS_CONFIG_STORE: path.join(dir, "config.json"),
    OS_FS_READ_ROOTS: dir, OS_FS_WRITE_ROOTS: dir,
  })) vi.stubEnv(name, value);
  const store = await import("./device-store");
  const { signSession } = await import("./session");
  const { registerSessionCookieReader, readSessionCookiesFromStore } = await import("./require-session");
  const requestHeaders = await import("@/lib/http/request-headers");
  registerSessionCookieReader(async () => readSessionCookiesFromStore(await requestHeaders.cookies()));
  const { scope, epoch } = await store.currentSessionPolicy("host");
  for (const [role, device_id] of [["viewer", "a".repeat(32)], ["operator", "b".repeat(32)]] as const) {
    await store.approveDevice(device_id, role, role);
    const issued_at = Date.now();
    cookies[role] = signSession({ issued_at, expires_at: issued_at + 3_600_000, device_id, cookie_scope: scope, cookie_epoch: epoch }, SECRET);
  }
  router = await import("@/lib/http/router");
}, 60_000);

afterAll(() => {
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function reachable(role?: DeviceRole): Promise<string[]> {
  const open: string[] = [];
  for (const route of router.getCompiledRoutes(process.cwd())) {
    // Logout would revoke the fixture session; it is covered by its own suite.
    if (route.pattern === "/api/auth/logout") continue;
    const mod = await import(/* @vite-ignore */ route.filePath) as Record<string, unknown>;
    const pathname = route.pattern
      .replace("managed-apps/[id]", "managed-apps/n8n").replace("[jobId]", "f".repeat(24))
      .replace(/\[\[?\.\.\.\w+\]\]?|\[\w+\]/g, "x1");
    for (const method of METHODS.filter((name) => typeof mod[name] === "function")) {
      const response = await router.dispatchMsoRequest(new Request(`https://mso.example${pathname}`, {
        method,
        headers: {
          host: "mso.example", "sec-fetch-site": "same-origin", "content-type": "application/json",
          ...(role ? { cookie: `__Host-session=${cookies[role]}` } : {}),
        },
        ...(method === "GET" ? {} : { body: "{}" }),
      }));
      await response.body?.cancel().catch(() => undefined);
      if (response.status !== 401 && response.status !== 403) open.push(`${method} ${route.pattern}`);
    }
  }
  return open;
}

describe("route authority", () => {
  it.each([
    ["an anonymous caller", undefined, PUBLIC],
    ["a viewer", "viewer", [...PUBLIC, ...VIEWER]],
    ["an operator", "operator", [...PUBLIC, ...VIEWER, ...OPERATOR]],
  ] as const)("exposes only the listed surface to %s", async (_name, role, allowed) => {
    const open = await reachable(role);
    expect(open.filter((entry) => !allowed.includes(entry))).toEqual([]);
    // The harness itself must be alive, or an all-401 router would pass silently.
    expect(open).toContain(role === "operator" ? "GET /api/v1/managed-apps" : role ? "GET /api/v1/fs/list" : "GET /api/health");
  }, 120_000);
});
