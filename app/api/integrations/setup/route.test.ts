import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MsoRequest } from "@/lib/http/mso-fetch";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
vi.mock("@/lib/host/audit-api", () => ({ audit: vi.fn() }));
let root: string;
beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), "mso-setup-route-")); process.env.OS_INFRA_STORE = path.join(root, "infra.json"); process.env.OS_PUBLIC_ORIGIN = "https://mso.example.test"; process.env.OS_MCP_UI_ORIGIN = "https://mso-ui.example.test"; vi.resetModules(); });
afterEach(async () => { vi.unstubAllGlobals(); vi.clearAllMocks(); delete process.env.OS_INFRA_STORE; delete process.env.OS_PUBLIC_ORIGIN; delete process.env.OS_MCP_UI_ORIGIN; await fs.rm(root, { recursive: true, force: true }); vi.resetModules(); });
const endpoint = "https://mso.example.test/api/integrations/setup";
function req(token: string, origin = "https://mso-ui.example.test", body: unknown = { action: "schema" }) {
  return new MsoRequest(endpoint, { method: "POST", headers: { origin, authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
}
it("allows only exact trusted Origins and never grants credentialed CORS", async () => {
  const { OPTIONS, POST } = await import("./route");
  const good = OPTIONS(new MsoRequest(endpoint, { method: "OPTIONS", headers: { origin: "https://mso-ui.example.test" } }));
  expect(good.status).toBe(204); expect(good.headers.get("access-control-allow-origin")).toBe("https://mso-ui.example.test");
  expect(good.headers.has("access-control-allow-credentials")).toBe(false);
  for (const origin of ["https://evil.invalid", "https://mso-ui.example.test.evil.invalid", "null"]) expect((await POST(req("x".repeat(43), origin))).status).toBe(403);
  expect((await POST(req("x".repeat(43)))).status).toBe(401);
});
it("safe schema is capability protected and secret fields have no prefill", async () => {
  const { openIntegrationSetup } = await import("@/lib/infra/setup-capability"), { POST } = await import("./route");
  const {integrationManage}=await import("@/lib/infra/connection-manage");
  await integrationManage({action:"user.create",confirm:true,user:"test-owner"});
  await integrationManage({action:"connection.create",confirm:true,user:"test-owner",provider:"composio",connection:"project",authMethod:"project"});
  const grant = await openIntegrationSetup("composio", "test-owner", "project",{user:"test-owner",connection:"project"});
  const response = await POST(req(grant.token)); expect(response.status).toBe(200);
  const text = await response.text(); expect(text).not.toContain(grant.token); expect(text).not.toContain('"value":');
  expect((await POST(req(grant.token, undefined, { action: "schema", provider: "hostinger" }))).status).toBe(400);
});
it("rejects oversized and non-JSON body before invoking any provider", async () => {
  const { POST } = await import("./route");
  expect((await POST(req("x".repeat(43), undefined, { action: "save", values: { apiKey: "x".repeat(18000) } }))).status).toBe(413);
  const input = req("x".repeat(43)); input.headers.set("content-type", "text/plain"); expect((await POST(input)).status).toBe(415);
});
it("serves uncached, unframeable HTML without an authenticated key", async () => {
  const { GET } = await import("./route"); const response = GET();
  expect(response.headers.get("cache-control")).toContain("no-store"); expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
});

it("audits a failed provider probe without exposing credential or provider response text", async () => {
  const { audit } = await import("@/lib/host/audit-api");
  const { openIntegrationSetup } = await import("@/lib/infra/setup-capability");
  const { integrationManage } = await import("@/lib/infra/connection-manage");
  const { POST } = await import("./route");
  const canary = "synthetic_credential_never_log";
  vi.stubGlobal("fetch", vi.fn(async () => new Response(canary, { status: 403 })));
  await integrationManage({ action: "user.create", confirm: true, user: "test-owner" });
  await integrationManage({ action: "connection.create", confirm: true, user: "test-owner", provider: "convex", connection: "prod", authMethod: "deployment" });
  const { token } = await openIntegrationSetup("convex", "test-device", "deployment", { user: "test-owner", connection: "prod" });
  const response = await POST(req(token, undefined, { action: "save", values: { deployKey: `prod:happy-otter-123|${canary}` } }));
  expect(response.status).toBe(422);
  const body = await response.text();
  expect(body).not.toContain(canary);
  expect(JSON.parse(body)).toMatchObject({ error: "credential_validation_failed", message: expect.stringContaining("Deployment key"), field: "deployKey", remainingAttempts: 4 });
  expect(audit).toHaveBeenCalledWith(expect.objectContaining({ actor: "test-device", action: "infra.write", target: "convex", ok: false, detail: "credential_validation_failed" }));
  expect(JSON.stringify(vi.mocked(audit).mock.calls)).not.toContain(canary);
});

it("distinguishes a missing authorization header from a closed setup without revealing a grant", async () => {
  const { POST } = await import("./route");
  const input = req("x".repeat(43));
  input.headers.delete("authorization");
  const response = await POST(input);
  expect(response.status).toBe(401);
  expect(await response.json()).toMatchObject({ error: "setup_expired_or_invalid", message: expect.stringContaining("Authorization header") });
});

it("verifies a fresh Cloudflare form after rejection, never reusing a consumed session", async () => {
  const { openIntegrationSetup } = await import("@/lib/infra/setup-capability");
  const { integrationManage } = await import("@/lib/infra/connection-manage");
  const { POST } = await import("./route");
  const target = { user: "demo", connection: "dns" };
  await integrationManage({ action: "user.create", confirm: true, user: target.user });
  await integrationManage({ action: "connection.create", confirm: true, ...target, provider: "cloudflare", authMethod: "direct" });
  const open = () => openIntegrationSetup("cloudflare", "demo-owner", "direct", target);
  const key = "synthetic-example-credential-never-log";
  const probe = vi.fn(async (url: string, init: RequestInit) => {
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer " + key);
    expect(new URL(url).hostname).toBe("api.cloudflare.com");
    return Response.json({ success: true, result: [] });
  });
  vi.stubGlobal("fetch", probe);
  const submit = (token: string) => POST(req(token, undefined, { action: "save", values: { apiToken: key } }));
  const first = await open();
  probe.mockResolvedValueOnce(Response.json({ success: false }, { status: 403 }));
  const rejection = await submit(first.token);
  expect(rejection.status).toBe(422);
  expect(await rejection.json()).toMatchObject({ error: "credential_validation_failed", remainingAttempts: 4 });
  expect((await submit(first.token)).status).toBe(200);
  expect((await submit(first.token)).status).toBe(401);
  const next = await open();
  expect((await submit(next.token)).status).toBe(200);
  expect(probe).toHaveBeenCalledTimes(5);
  expect(JSON.stringify(next.setup)).not.toContain(key);
});
