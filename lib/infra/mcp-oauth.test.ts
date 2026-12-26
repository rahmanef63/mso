// The real routes, store, HTTP client and MCP client against a local server. Only DNS and the
// socket's destination are rewired, so nothing leaves the machine.
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import type { RequestOptions, Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MsoRequest } from "@/lib/http/mso-fetch";
import { fakeOAuthMcp } from "./_mcp-oauth-fixture";

type ActualHttp = typeof import("node:http");
const wire = vi.hoisted(() => ({ port: 0 }));
vi.mock("node:https", async () => {
  const http = await vi.importActual<ActualHttp>("node:http");
  return { request: (options: RequestOptions, done: never) => http.request({ ...options, protocol: "http:", hostname: "127.0.0.1", port: wire.port, lookup: undefined, headers: { ...options.headers as Record<string, string>, "x-test-host": String(options.hostname) } }, done) };
});
vi.mock("node:dns/promises", () => ({ lookup: async () => [{ address: "1.1.1.1", family: 4 }] }));
vi.mock("@/lib/host/audit-api", () => ({ audit: async () => undefined }));
const session = vi.hoisted(() => ({ role: "owner" }));
vi.mock("@/lib/auth/require-session", () => ({ getSessionContext: async () => ({ role: session.role, session: { device_id: "device", cookie_scope: "scope", cookie_epoch: 1, issued_at: 1, expires_at: Date.now() + 60_000 } }) }));
vi.mock("./google-oauth-flow", () => ({ assertGoogleActor: async () => undefined }));

const root = await mkdtemp(path.join(os.tmpdir(), "mso-mcp-oauth-")), storePath = path.join(root, "infra.json");
process.env.OS_INFRA_STORE = storePath; process.env.OS_INTEGRATION_SETUP_DIR = path.join(root, "setup"); process.env.OS_PUBLIC_ORIGIN = "https://mso.example.com";
const { manageIntegrationAction: manage, executeIntegrationAction: execute } = await import("./connection-dispatch");
const { credentialSnapshot, saveConnectionValues, resolveIntegration } = await import("./connection-service");
const { POST: start } = await import("@/app/api/integrations/mcp/start/route");
const { GET: callback } = await import("@/app/api/integrations/mcp/callback/route");
const { GET: clientDocument } = await import("@/app/api/integrations/mcp/client-metadata/route");
const { mutateIntegrationState } = await import("./connection-storage");

let fake = fakeOAuthMcp("api.elevenlabs.io", "/v1/mcp"), server: Server;
const voices = { user: "owner", provider: "elevenlabs-mcp", connection: "voice" };
const run = (operation: string, args: Record<string, unknown> = {}, ref = voices) => execute({ ...ref, operation, arguments: args, confirm: true });
const summary = async (ref = voices) => await resolveIntegration(ref.provider, ref) as Record<string, unknown>;

async function begin(ref = voices) {
  const response = await start(new MsoRequest("https://mso.example.com/api/integrations/mcp/start", { method: "POST", headers: { "content-type": "application/json", origin: "https://mso.example.com", host: "mso.example.com" }, body: JSON.stringify(ref) }));
  return { status: response.status, body: await response.json() as Record<string, string>, cookie: response.headers.get("set-cookie")?.split(";")[0] ?? "" };
}
const finish = async (query: URLSearchParams, cookie: string) => (await callback(new MsoRequest(`https://mso.example.com/api/integrations/mcp/callback?${query}`, { headers: { host: "mso.example.com", cookie } }))).headers.get("location");
async function signIn(ref = voices) {
  const flow = await begin(ref);
  expect(flow.status, JSON.stringify(flow.body)).toBe(200);
  return finish(fake.approve(flow.body.authorizationUrl), flow.cookie);
}

beforeAll(async () => {
  const { createServer } = await vi.importActual<ActualHttp>("node:http");
  server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    fake.respond({ host: String(request.headers["x-test-host"]), method: String(request.method), path: String(request.url), headers: request.headers, body }, response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  wire.port = (server.address() as AddressInfo).port;
  await manage({ action: "user.create", user: "owner", confirm: true });
  await manage({ action: "user.create", user: "other", confirm: true });
});
afterAll(async () => { server.close(); await rm(root, { recursive: true, force: true }); });
beforeEach(async () => {
  session.role = "owner";
  fake = fakeOAuthMcp("api.elevenlabs.io", "/v1/mcp");
  await manage({ action: "connection.delete", ...voices, confirm: true }).catch(() => undefined);
  await manage({ action: "connection.create", ...voices, source: "direct", authMethod: "oauth2", confirm: true });
});

describe("ElevenLabs MCP sign-in", () => {
  it("signs in with MSO's public client document, then lists and calls tools", async () => {
    expect(await summary()).toMatchObject({ state: "authorization-required", missing: [] });
    const flow = await begin(), url = new URL(flow.body.authorizationUrl);
    expect(flow.body.issuer).toBe("https://auth.example.com");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: "https://mso.example.com/api/integrations/mcp/client-metadata", redirect_uri: "https://mso.example.com/api/integrations/mcp/callback",
      resource: "https://api.elevenlabs.io/v1/mcp", code_challenge_method: "S256", scope: "voices:read offline_access",
    });
    const document = await (await clientDocument()).json() as Record<string, unknown>;
    expect(document).toMatchObject({ client_id: url.searchParams.get("client_id"), redirect_uris: [url.searchParams.get("redirect_uri")], token_endpoint_auth_method: "none" });

    const query = fake.approve(flow.body.authorizationUrl);
    expect(await finish(query, flow.cookie)).toBe("https://mso.example.com/integrations?provider=elevenlabs-mcp&user=owner&connection=voice&mcp=authorized");
    expect(await finish(query, flow.cookie)).toBe("https://mso.example.com/integrations?mcp=retry");

    const listed = await run("mcp.tools.list") as { result: { name: string }[] };
    expect(listed.result.map((tool) => tool.name)).toEqual(["list_voices", "text_to_speech"]);
    const called = JSON.stringify(await run("mcp.tool", { name: "list_voices", arguments: {} }));
    expect(called).toContain("ran list_voices with [redacted]");
    expect(await execute({ ...voices, operation: "verify" })).toMatchObject({ ok: true });
    const shown = await summary();
    expect(shown).toMatchObject({ state: "verified", mcpSignIn: { signedIn: true, permissions: ["voices:read"] } });
    expect(JSON.stringify(shown)).not.toMatch(/access-token|refresh-token|verifier|stateHash/);
  });

  it("refuses a callback with another browser's cookie, a wrong issuer or a denied consent", async () => {
    for (const change of ["cookie", "iss", "missing-iss", "denied"]) {
      const flow = await begin(), query = fake.approve(flow.body.authorizationUrl);
      if (change === "iss") query.set("iss", "https://evil.example.com");
      if (change === "missing-iss") query.delete("iss");
      if (change === "denied") { query.delete("code"); query.set("error", "access_denied"); }
      const cookie = change === "cookie" ? `${flow.cookie.split("=")[0]}=${"x".repeat(43)}` : flow.cookie;
      expect(await finish(query, cookie), change).toBe("https://mso.example.com/integrations?mcp=retry");
    }
    expect(fake.seen.some((row) => row.path === "/token")).toBe(false);
    await expect(run("mcp.tools.list")).rejects.toThrow();
  });

  it("lets only an owner start", async () => {
    session.role = "operator";
    expect((await begin()).status).toBe(403);
  });

  it("renews an expiring token once and asks for a new sign-in when renewal is refused", async () => {
    fake.options.expiresIn = 30;
    await signIn();
    await Promise.all([run("mcp.tools.list"), run("mcp.tools.list")]);
    expect(fake.seen.filter((row) => row.path === "/token" && row.body.includes("refresh_token=refresh-token-1&")).length).toBe(1);
    fake.options.refresh = "revoked";
    await expect(run("mcp.tools.list")).rejects.toThrow("mcp_reauthorization_required");
    expect(await summary()).toMatchObject({ state: "reauthorization-required" });
  });

  it("keeps the sign-in for a new tool list, and drops it for another region", async () => {
    await signIn();
    const save = async (values: Record<string, string>) => saveConnectionValues(voices.provider, voices, values, (await credentialSnapshot(voices.provider, voices)).connection, false);
    await save({ allowedTools: "list_voices" });
    expect(((await run("mcp.tools.list")) as { result: unknown[] }).result).toHaveLength(1);
    await expect(run("mcp.tool", { name: "text_to_speech" })).rejects.toThrow("mcp_tool_not_allowed");
    await save({ region: "EU" });
    expect(await readFile(storePath, "utf8")).not.toContain("access-token");
    expect(await summary()).toMatchObject({ state: "authorization-required" });
  });

  it("never carries the sign-in to a copy, a share or a disconnected connection", async () => {
    await signIn();
    await expect(manage({ action: "connection.share", ...voices, target: "other", confirm: true })).rejects.toThrow("mcp_shared_authorization_not_supported");
    await manage({ action: "connection.duplicate", ...voices, target: "other", copyCredentials: true, confirm: true });
    expect(await summary({ ...voices, user: "other" })).toMatchObject({ state: "authorization-required" });
    await run("mcp.disconnect");
    expect(await readFile(storePath, "utf8")).not.toMatch(/access-token|refresh-token/);
  });
});

describe("custom MCP sign-in", () => {
  const custom = { user: "owner", provider: "mcp", connection: "crm" };
  beforeEach(async () => {
    fake = fakeOAuthMcp("mcp.example.org", "/mcp");
    await manage({ action: "connection.delete", ...custom, confirm: true }).catch(() => undefined);
    await manage({ action: "connection.create", ...custom, source: "direct", authMethod: "oauth2", confirm: true });
    await saveConnectionValues("mcp", custom, { endpoint: "https://mcp.example.org/mcp" }, (await credentialSnapshot("mcp", custom)).connection, false);
  });

  it("discovers and calls project tools across a renewal, but rejects changed or disconnected sign-ins", async ({ onTestFinished }) => {
    const project = path.join(root, "test-project");
    await mkdir(project);
    vi.stubEnv("OS_FS_READ_ROOTS", project);
    onTestFinished(() => { vi.unstubAllEnvs(); });
    expect(await signIn(custom)).toContain("mcp=authorized");
    const { listProjectMcpToolPage, callProjectMcpTool } = await import("@/lib/host/project-mcp-client");
    const binding = { url: "https://mcp.example.org/mcp", integration: { user: custom.user, connection: custom.connection } };
    await writeFile(path.join(project, ".mcp.json"), JSON.stringify({ mcpServers: { crm: binding } }));
    const list = (cursor?: string, actor = "owner-a") =>
      listProjectMcpToolPage(project, "crm", { limit: 1, cursor }, actor);
    const call = () => callProjectMcpTool(project, "crm", "list_voices", {}, "owner-a");
    const first = await list();
    expect(first.tools.map(t => t.name)).toEqual(["list_voices"]);
    expect(first.nextCursor).toBeTruthy();
    await expect(list(first.nextCursor, "owner-b")).rejects.toThrow(/cursor/);
    await mutateIntegrationState(state => {
      state.users.owner.connections.mcp.crm.mcpOAuth!.expiresAt = Date.now() + 1000;
    });
    const next = await list(first.nextCursor);
    expect(next.tools.map(t => t.name)).toEqual(["text_to_speech"]);
    expect(fake.seen.filter(r => r.path === "/token" && r.body.includes("grant_type=refresh_token"))).toHaveLength(1);
    const result = JSON.stringify(await call());
    expect(result).toContain("ran list_voices with [redacted]");
    expect(result).not.toMatch(/access-token|refresh-token/);
    await run("mcp.disconnect", {}, custom);
    await expect(list()).rejects.toThrow("mcp_sign_in_required");
    await expect(call()).rejects.toThrow("mcp_sign_in_required");
    expect(await signIn(custom)).toContain("mcp=authorized");
    await expect(list(first.nextCursor)).rejects.toThrow(/cursor/);
    expect((await list()).tools[0].name).toBe("list_voices");
  });

  it("registers itself when the server does not read client documents", async () => {
    Object.assign(fake.options, { metadataDocument: false, registration: true });
    expect(await signIn(custom)).toContain("mcp=authorized");
    expect(new URLSearchParams(fake.seen.find((row) => row.path === "/token")?.body).get("client_id")).toBe("registered-client");
    expect(((await run("mcp.tools.list", {}, custom)) as { result: unknown[] }).result).toHaveLength(2);
  });

  it("refuses servers it cannot sign in to safely", async () => {
    const refused = async (options: Partial<typeof fake.options>) => {
      fake = fakeOAuthMcp("mcp.example.org", "/mcp");
      Object.assign(fake.options, options);
      return (await begin(custom)).body.error;
    };
    expect(await refused({ s256: false })).toBe("mcp_oauth_pkce_required");
    expect(await refused({ issuer: "https://evil.example.com" })).toBe("mcp_oauth_metadata_invalid");
    expect(await refused({ resource: "https://other.example.com/mcp" })).toBe("mcp_oauth_metadata_invalid");
    expect(await refused({ metadataDocument: false })).toBe("mcp_oauth_client_unsupported");
  });

  it("does not accept a stored grant without an identity", async () => {
    await signIn(custom);
    await expect(mutateIntegrationState((state) => { delete (state.users.owner.connections.mcp.crm.mcpOAuth as { id?: string }).id; })).rejects.toThrow("invalid_mcp_runtime_store");
  });
});
