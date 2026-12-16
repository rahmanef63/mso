import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
vi.mock("@/lib/host/audit-api", () => ({ audit: vi.fn() }));
let root: string;
const KEY = "opaque_synthetic_composio_test_key";
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "mso-setup-test-"));
  process.env.OS_INFRA_STORE = path.join(root, "infra.json");
  vi.resetModules();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
});
afterEach(async () => { vi.unstubAllGlobals(); delete process.env.OS_INFRA_STORE; await fs.rm(root, { recursive: true, force: true }); vi.resetModules(); });
async function openBound(api:typeof import("./setup-capability"), method="project", principal="test-owner") {
  const {integrationManage}=await import("./connection-manage");const {readIntegrationState}=await import("./connection-storage");
  let state=await readIntegrationState();const user=state.defaultUser??"test-user";
  if(!state.users[user])await integrationManage({action:"user.create",confirm:true,user});
  state=await readIntegrationState();const id=Object.values(state.users[user].connections.composio??{}).find(c=>c.authMethod===method)?.id??method;
  if(!state.users[user].connections.composio?.[id])await integrationManage({action:"connection.create",confirm:true,user,provider:"composio",connection:id,authMethod:method});
  return api.openIntegrationSetup("composio",principal,method,{user,connection:id});
}
describe("native integration setup capabilities", () => {
  it("binds a hashed, owner-only, expiring grant to a provider/method", async () => {
    const api = await import("./setup-capability");
    const grant = await openBound(api);
    expect(grant.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const file = path.join(root, "integration-setup", createHash("sha256").update(grant.token).digest("hex") + ".json");
    const handle = await fs.open(file, "r");
    try {
      expect((await handle.stat()).mode & 0o777).toBe(0o600);
      const stored = await handle.readFile("utf8"); expect(stored).not.toContain(grant.token); expect(stored).toContain("test-owner");
    } finally { await handle.close(); }
    expect(grant.setup.fields.map(f => f.key)).toEqual(["apiKey"]);
    expect(grant.setup.expiresAt - Date.now()).toBeLessThanOrEqual(600000);
    await expect(api.consumeIntegrationSetup(grant.token, { orgApiKey: KEY })).rejects.toMatchObject({ code: "invalid_fields" });
    await expect(api.openIntegrationSetup("composio", "", "project")).rejects.toMatchObject({ status: 403 });
  });
  it("verifies candidates before saving and returns no secrets", async () => {
    const api = await import("./setup-capability"), store = await import("./store");
    const grant = await openBound(api);
    const output = await api.consumeIntegrationSetup(grant.token, { apiKey: ` ${KEY} ` });
    expect(output.verified).toBe(true); expect(JSON.stringify(output)).not.toContain(KEY);
    expect((await store.readInfraProvider("composio")).apiKey).toBe(KEY);
    expect(JSON.stringify(store.summarizeInfraProvider("composio", await store.readInfraProvider("composio")))).not.toContain(KEY);
    await expect(api.consumeIntegrationSetup(grant.token, { apiKey: KEY })).rejects.toMatchObject({ status: 401 });
  });
  it("failed probes cannot replace existing keys; a session permits bounded retries", async () => {
    const api = await import("./setup-capability"), store = await import("./store");
    await store.setInfraProvider("composio", { apiKey: "original_synthetic_key_keep_me" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(KEY, { status: 403 })));
    const grant = await openBound(api);
    for (let remainingAttempts = 4; remainingAttempts >= 0; remainingAttempts--) {
      await expect(api.consumeIntegrationSetup(grant.token, { apiKey: KEY })).rejects.toMatchObject({ code: "credential_validation_failed", remainingAttempts });
    }
    await expect(api.consumeIntegrationSetup(grant.token, { apiKey: KEY })).rejects.toMatchObject({ code: "setup_attempts_exhausted", remainingAttempts: 0 });
    const reopened = await openBound(api);
    expect(reopened.setup.remainingAttempts).toBe(5);
    expect(reopened.token).not.toBe(grant.token);
    expect((await store.readInfraProvider("composio")).apiKey).toBe("original_synthetic_key_keep_me");
    expect(JSON.stringify(grant.setup)).not.toContain("original_synthetic_key_keep_me");
  });
  it("expired grants and concurrent replays fail closed", async () => {
    const api = await import("./setup-capability");
    const expired = await openBound(api);
    const file = path.join(root, "integration-setup", createHash("sha256").update(expired.token).digest("hex") + ".json");
    const row = JSON.parse(await fs.readFile(file, "utf8")); row.expiresAt = Date.now() - 1; await fs.writeFile(file, JSON.stringify(row));
    await expect(api.describeIntegrationSetup(expired.token)).rejects.toMatchObject({ status: 401 });
    const grant = await openBound(api);
    const results = await Promise.allSettled([api.consumeIntegrationSetup(grant.token, { apiKey: KEY }), api.consumeIntegrationSetup(grant.token, { apiKey: KEY })]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
  });
  it("organization keys use the correct header and are masked in summaries", async () => {
    const api = await import("./setup-capability"), store = await import("./store");
    const grant = await openBound(api,"organization");
    await api.consumeIntegrationSetup(grant.token, { orgApiKey: KEY });
    const [url, options] = vi.mocked(fetch).mock.calls[0];
    expect(String(url)).toContain("/api/v3.1/org/owner/project/list"); expect(options?.headers).toEqual({ "x-org-api-key": KEY });
    expect(store.summarizeInfraProvider("composio", await store.readInfraProvider("composio")).values.orgApiKey).toBe("configured");
  });
  it("standalone page contains no grant and its inline script parses", async () => {
    const { integrationSetupPage } = await import("./setup-page");
    const result = integrationSetupPage(); expect(result.csp).toContain("frame-ancestors 'none'");
    // Every inline block must parse. A greedy match would concatenate them into one string and
    // only pass while the page happened to have a single block.
    const scripts = [...result.html.matchAll(/<script nonce="[^"]+">([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    expect(scripts.length).toBeGreaterThan(0);
    for (const [index, source] of scripts.entries())
      expect(() => new Function(source), `inline script ${index} must parse`).not.toThrow();
    expect(result.html).not.toContain(KEY); expect(result.html).not.toContain("si-coder");
  });
});

it.each([
  ["a blank deployment name", ""], ["a pasted hostname", "happy-otter-123.convex.cloud"],
  ["a pasted regional URL", "https://happy-otter-123.eu-west-1.convex.cloud/"], ["a prefixed name", "prod:happy-otter-123"],
])("normalizes a Convex deploy key with %s and validates before saving", async (_, deploymentName) => {
  const api = await import("./setup-capability");
  const { integrationManage } = await import("./connection-manage");
  const { credentialSnapshot } = await import("./connection-service");
  await integrationManage({action:"user.create",confirm:true,user:"convex-test"});
  await integrationManage({action:"connection.create",confirm:true,user:"convex-test",provider:"convex",connection:"prod",authMethod:"deployment",source:"direct"});
  const key = "prod:happy-otter-123|synthetic_deploy_key_1234567890";
  const mock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/url_for_key")) return new Response(JSON.stringify("https://happy-otter-123.eu-west-1.convex.cloud"));
    if (url.endsWith("/deployment_info")) return new Response(JSON.stringify({kind:"cloud"}));
    return new Response(null,{status:404});
  });
  vi.stubGlobal("fetch",mock);
  const grant = await api.openIntegrationSetup("convex","test-owner","deployment",{user:"convex-test",connection:"prod"});
  expect(grant.setup.fields.find(field=>field.key==="deploymentName")?.required).toBe(false);
  await expect(api.consumeIntegrationSetup(grant.token,{deployKey:key,deploymentName:"wrong-deployment"})).rejects.toMatchObject({code:"convex_deployment_key_target_mismatch"});
  await expect(api.consumeIntegrationSetup(grant.token,{deployKey:key.replace("prod:","dev:"),deploymentName})).rejects.toMatchObject({code:"convex_deployment_key_type",field:"deployKey",remainingAttempts:5});
  await expect(api.consumeIntegrationSetup(grant.token,{deployKey:"preview:test-team:test-project|fake-credential",deploymentName})).rejects.toMatchObject({code:"convex_deployment_key_type",field:"deployKey"});
  await expect(api.consumeIntegrationSetup(grant.token, {
    deployKey: "prod:happy-otter-123|\nsynthetic_deploy_key_1234567890",
    deploymentName,
  })).rejects.toMatchObject({ code: "invalid_fields", field: "deployKey" });
  expect(mock).not.toHaveBeenCalled();
  const result = await api.consumeIntegrationSetup(grant.token,{deployKey:deploymentName ? `\tCONVEX_DEPLOY_KEY='${key}'\n` : `${key}\n`,deploymentName});
  expect(result.verified).toBe(true);
  expect(JSON.stringify(result)).not.toContain(key);
  const stored = await credentialSnapshot("convex",{user:"convex-test",connection:"prod"});
  expect(stored.connection.values.deploymentName).toBe("happy-otter-123");
  expect(stored.connection.values.deployKey).toBe(key);
});

it("can rotate an existing Convex development connection without retargeting it", async () => {
  const setup = await import("./setup-capability");
  const { integrationManage } = await import("./connection-manage");
  const { credentialSnapshot, saveConnectionValues } = await import("./connection-service");
  const target = { user: "convex-test", connection: "dev" };
  await integrationManage({ action: "user.create", confirm: true, user: target.user });
  await integrationManage({ action: "connection.create", confirm: true, ...target, provider: "convex", authMethod: "deployment" });
  const { connection } = await credentialSnapshot("convex", target);
  await saveConnectionValues("convex", target, { deployKey: "dev:happy-otter-123|synthetic-old-key", deploymentName: "happy-otter-123" }, connection);
  const mock = vi.fn(async (input: RequestInfo | URL) => new Response(JSON.stringify(
    String(input).endsWith("/url_for_key") ? "https://happy-otter-123.convex.cloud" : { kind: "cloud", deploymentType: "dev" },
  )));
  vi.stubGlobal("fetch", mock);
  const { token } = await setup.openIntegrationSetup("convex", "test-owner", "deployment", target);
  await expect(setup.consumeIntegrationSetup(token, { deployKey: "dev:wrong-deployment|synthetic-new-key" })).rejects.toMatchObject({ code: "convex_deployment_key_type" });
  expect(mock).not.toHaveBeenCalled();
  await expect(setup.consumeIntegrationSetup(token, { deployKey: "dev:happy-otter-123|synthetic-new-key" })).resolves.toMatchObject({ verified: true });
});

it("diagnoses a team token rejected by the Convex personal method without saving it", async () => {
  const setup = await import("./setup-capability");
  const { integrationManage } = await import("./connection-manage");
  const { credentialSnapshot } = await import("./connection-service");
  const target = { user: "convex-test", connection: "personal" };
  await integrationManage({ action: "user.create", confirm: true, user: target.user });
  await integrationManage({ action: "connection.create", confirm: true, ...target, provider: "convex", authMethod: "personal" });
  const mock = vi.fn(async (input: RequestInfo | URL) => String(input).endsWith("/v1/token_details")
    ? Response.json({ type: "teamToken" }) : new Response(null, { status: 403 }));
  vi.stubGlobal("fetch", mock);
  const { token } = await setup.openIntegrationSetup("convex", "test-owner", "personal", target);
  await expect(setup.consumeIntegrationSetup(token, { personalToken: "synthetic-convex-team-token" })).rejects.toMatchObject({
    code: "convex_team_token_requires_team_method", field: "personalToken", detail: expect.stringContaining("new named Convex connection"),
  });
  expect(mock.mock.calls.map(([url]) => String(url))).toEqual([
    "https://api.convex.dev/v1/list_personal_access_tokens?limit=1", "https://api.convex.dev/v1/token_details",
  ]);
  const { connection } = await credentialSnapshot("convex", target);
  expect(connection).toMatchObject({ authMethod: "personal", values: {} });
  expect(Object.keys(connection.values)).toHaveLength(0);
});
