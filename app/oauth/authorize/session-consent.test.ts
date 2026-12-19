import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { signSession } from "@/lib/auth/session";
import { sha256b64url, sha256hex } from "@/lib/security/pkce";

const root = await mkdtemp(join(tmpdir(), "mso-consent-"));
const origin = "https://mso.example.test", callback = "https://client.invalid/callback";
const secret = randomUUID(), verifier = "v".repeat(50);
const projects = join(root, "projects"), project = sha256hex(projects).slice(0, 32) + "/orchard";
await mkdir(join(projects, "orchard"), { recursive: true });
await mkdir(join(projects, "orchard-two"));
for (const [key, value] of Object.entries({
  HOME: root, OS_MCP_STORE: join(root, "mcp.json"), OS_DEVICE_STORE: join(root, "devices.json"),
  OS_AUDIT_LOG: join(root, "audit"), OS_MCP_ACTIVITY_LOG: join(root, "activity"), OS_FS_READ_ROOTS: projects,
  OS_SESSION_SECRET: secret, OS_MCP_ENABLED: "1", OS_PUBLIC_ORIGIN: origin,
})) vi.stubEnv(key, value);

const [devices, store, state, auth, token, mcp] = await Promise.all([
  import("@/lib/auth/device-store"), import("@/lib/mcp/store"), import("@/lib/mcp/store-state"),
  import("./route"), import("../token/route"), import("../../mcp/route"),
]);
const { registerSessionCookieReader } = await import("@/lib/auth/require-session");
let deviceId: string, cookie: string, clientId: string;
const login = async (id: string, ttl = 3_600_000) => {
  const { epoch, scope } = await devices.currentSessionPolicy("host");
  const now = Date.now();
  cookie = signSession({ device_id: id, issued_at: now, expires_at: now + ttl, cookie_epoch: epoch, cookie_scope: scope }, secret);
};
registerSessionCookieReader(() => [{ value: cookie }]);
beforeEach(async () => {
  vi.stubEnv("OS_TENANCY_MODE", "legacy").stubEnv("MSO_MCP_CATALOG_MODE", "v3").stubEnv("OS_MCP_MAX_SCOPE", "exec");
  deviceId = randomUUID();
  await devices.approveDevice(deviceId, "Fixture owner");
  await login(deviceId);
  clientId = await store.registerClient("Fixture client", [callback, callback + "/alternate"]);
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => { await store.flushTokenTouches(); vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }); });

async function offer(id = clientId) {
  const query = new URLSearchParams({
    redirect_uri: callback, client_id: id, code_challenge: sha256b64url(verifier),
    code_challenge_method: "S256", state: randomUUID(), scope: "read offline_access",
  });
  const response = await auth.GET(new Request(origin + "/oauth/authorize?" + query));
  const html = await response.text();
  const limited = html.match(/<form[^>]+class="session"[^>]*>([\s\S]*?)<\/form>/)?.[1] ?? "";
  return new URLSearchParams([...limited.matchAll(/type="hidden" name="([^"]+)" value="([^"]*)"/g)].map(([, key, value]) => [key, value]));
}
const post = (route: string, body: URLSearchParams) => new Request(origin + route,
  { method: "POST", headers: { Origin: origin }, body });
async function decide(form: URLSearchParams, action = "grant", selected?: string) {
  form.set("session_approval", action);
  if (selected) form.set("session_project", selected);
  const response = await auth.POST(post("/oauth/authorize", form));
  const html = await response.text();
  return { status: response.status, denied: html.includes("error=access_denied"), code: html.match(/code=(mso_code_[\w-]+)/)?.[1] };
}
const exchange = (code = "", proof = verifier) => token.POST(post("/oauth/token", new URLSearchParams({
  grant_type: "authorization_code", code, code_verifier: proof, client_id: clientId, redirect_uri: callback,
})));
async function issue(selected?: string, action = "grant") {
  const { code } = await decide(await offer(), action, selected);
  expect(Boolean(code)).toBe(true);
  const response = await exchange(code);
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.scope).toBe("read");
  expect(body.refresh_token).toBeUndefined();
  expect(body.expires_in).toBeLessThanOrEqual(900);
  return body.access_token as string;
}
async function request(access: string, method: string, params: Record<string, unknown> = {}, modern = false) {
  const version = "2026-07-28";
  if (modern) params._meta = { "io.modelcontextprotocol/protocolVersion": version, "io.modelcontextprotocol/clientCapabilities": {} };
  const response = await mcp.POST(new Request(origin + "/mcp", {
    method: "POST", headers: { authorization: "Bearer " + access, "content-type": "application/json",
      ...(modern ? { "MCP-Protocol-Version": version, "Mcp-Method": method } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  }));
  return { status: response.status, ...await response.json() };
}
const call = (access: string, name: string, args = {}) => request(access, "tools/call", { name, arguments: args });

describe("Owner session approval through OAuth and /mcp", () => {
  it("issues nothing on GET or denial, consumes one-use proofs and validates PKCE", async () => {
    expect((await offer("unregistered")).has("session_proof")).toBe(false);
    const form = await offer();
    expect(form.get("offline_access")).toBe("0");
    expect((await decide(form, "deny")).denied).toBe(true);
    expect((await decide(form)).status).toBe(400);
    expect((await store.listTokens()).some(row => row.clientId === clientId)).toBe(false);
    const { code } = await decide(await offer());
    expect((await exchange(code, "x".repeat(50))).status).toBe(400);
    expect((await exchange(code)).status).toBe(400);
  });

  it("shows only approved operations and blocks access via alternate RPC methods or workflow arguments", async () => {
    const access = await issue(project);
    const { tools, ttlMs } = (await request(access, "tools/list", {}, true)).result;
    expect(ttlMs).toBe(0);
    expect(tools.map((t: { name: string }) => t.name)).toEqual(["mso_help", "mso_project"]);
    expect(tools[1].inputSchema.properties.action.enum).toEqual(["capabilities"]);
    expect(tools[1].inputSchema.properties.project.enum).toEqual([project]);
    expect((await call(access, "mso_help")).result.isError).not.toBe(true);
    const capability = { action: "capabilities", project };
    const result = await call(access, "mso_project", capability);
    expect(result.result.isError).not.toBe(true);
    expect(JSON.stringify(result.result).includes(project)).toBe(true);
    for (const args of [{ ...capability, project: project + "-two" }, { ...capability, project_id: project + "-two" },
      { ...capability, workflow_id: "other" }, { ...capability, user: "other" }, { action: "list" }, { action: "get", project }])
      expect((await call(access, "mso_project", args)).error.code).toBe(-32602);
    for (const name of ["project_capabilities", "fs_read", "fs_delete", "integration_execute", "project_mcp_call", "mso_infra", "mso_terminal", "future_read"])
      expect((await call(access, name, { action: "deploy" })).error.code).toBe(-32602);
    for (const method of ["resources/read", "resources/list", "skills/list", "skills/get"])
      expect((await request(access, method)).error.code).toBe(-32602);
  });

  it("never widens help-only consent, fresh codes or family lifetime on reuse", async () => {
    const stale = await offer(), access = await issue();
    expect((await call(access, "mso_project", { action: "capabilities", project })).error.code).toBe(-32602);
    expect((await decide(await offer(), "reuse", project)).status).toBe(400);
    const next = await issue(undefined, "reuse");
    expect((await store.validateToken(next))?.expiresAt).toEqual((await store.validateToken(access))?.expiresAt);
    const pending = await decide(await offer(), "reuse");
    expect((await decide(await offer(), "revoke")).status).toBe(200);
    expect((await exchange(pending.code)).status).toBe(400);
    expect((await decide(stale)).status).toBe(400);
    for (const value of [access, next]) expect((await request(value, "ping")).status).toBe(401);
    const audit = await readFile(join(root, "audit"), "utf8");
    for (const event of ["grant", "reuse", "refused", "revoke"]) expect(audit.includes('"' + event + '"')).toBe(true);
    for (const hidden of [access, next, cookie, project, clientId, callback, verifier]) expect(audit.includes(hidden)).toBe(false);
  });

  it("rejects stale login, permission changes, cross-owner proofs and cross-tenant access", async () => {
    const form = await offer(), other = randomUUID();
    await devices.approveDevice(other);
    await login(other);
    expect((await decide(form)).status).toBe(400);
    await login(deviceId);
    const access = await issue();
    vi.stubEnv("OS_TENANCY_MODE", "tenant-preview");
    expect((await request(access, "ping")).status).toBe(401);
    vi.stubEnv("OS_TENANCY_MODE", "legacy");
    await devices.setDeviceRole(deviceId, "viewer");
    expect((await request(access, "ping")).status).toBe(401);
    await devices.setDeviceRole(deviceId, "owner");
    expect((await request(access, "ping")).status).toBe(401);
    const fresh = await issue();
    await devices.invalidateDeviceSessions(deviceId);
    expect((await request(fresh, "ping")).status).toBe(401);
  });

  it("enforces expiry, administrator revocation and legacy-only project aliases", async () => {
    vi.stubEnv("MSO_MCP_CATALOG_MODE", "legacy");
    await login(deviceId, 30_000);
    const access = await issue(project);
    expect((await call(access, "project_capabilities", { project })).result.isError).not.toBe(true);
    const record = (await store.validateToken(access))!;
    expect(record.expiresAt - Date.now()).toBeLessThanOrEqual(30_000);
    const settings = await import("../../api/mcp/tokens/route");
    const revoke = await settings.DELETE(new Request(origin + "/api/mcp/tokens?id=" + record.hash.slice(0, 16), { method: "DELETE" }));
    expect((await revoke.json()).revoked).toBe(1);
    expect((await request(access, "ping")).status).toBe(401);
    const next = await issue();
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 30_001);
    expect((await request(next, "ping")).status).toBe(401);
  });

  it.each(["tools", "arguments"])("refuses a bearer after its %s permissions change", async (field) => {
    const access = await issue(project);
    await state.mutateMcpStore(async () => {
      const data = await state.readMcpStore(), row = data.tokens[sha256hex(access)];
      if (field === "tools") row.allowedTools = [];
      else row.toolArgumentConstraints = {};
      await state.commitMcpStore(data);
    });
    expect((await request(access, "tools/list")).status).toBe(401);
  });
  it("refuses changed OAuth fields, duplicate decisions, imprecise projects and expired proofs", async () => {
    for (const [key, value] of [["scope", "exec"], ["offline_access", "1"], ["state", "changed"],
      ["redirect_uri", callback + "/alternate"], ["code_challenge", "a".repeat(43)], ["tenantId", "other"]]) {
      const form = await offer(); form.set(key, value);
      expect((await decide(form)).status).toBe(400);
    }
    const crossClient = await offer();
    crossClient.set("client_id", await store.registerClient("Other client", [callback]));
    expect((await decide(crossClient)).status).toBe(400);
    const repeated = await offer(); repeated.append("scope", "read");
    expect((await decide(repeated)).status).toBe(400);
    expect((await decide(await offer(), "grant", "orchard")).status).toBe(400);
    const stale = await offer();
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 120_001);
    expect((await decide(stale)).status).toBe(400);
  });
});
