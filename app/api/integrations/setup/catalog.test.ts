import fc from "fast-check";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { MsoRequest } from "@/lib/http/mso-fetch";
import { connectionCatalog } from "@/lib/infra/connection-registry";

const origin = "https://mso.example.test";
const user = "setup-fixture";
const tokenValue = "synthetic-value-for-provider-fixtures";
const catalog = connectionCatalog();
const cases = catalog.flatMap(provider => provider.sources.flatMap(source => source.methods.map(method => ({
  provider: provider.id, source: source.id, method: method.id, connection: source.id + "-" + method.id,
  googleConsent: provider.nativeGoogle && !provider.configurationOnly,
}))));
const forms = cases.filter(row => row.source === "direct" && !row.googleConsent);
const external = cases.filter(row => row.source !== "direct" || row.googleConsent);

vi.mock("@/lib/host/audit-api", () => ({ audit: vi.fn() }));
// Keep real store, normalization, grant checks and Cloudflare's HTTP adapter.
// Stub the other remote verifiers. No test can contact a provider.
vi.mock("@/lib/infra/clients", async importOriginal => {
  const real = await importOriginal() as typeof import("@/lib/infra/clients");
  return { ...real, doctorInfraProvider: (id: Parameters<typeof real.doctorInfraProvider>[0], values: Record<string, string>) =>
    id === "cloudflare" ? real.doctorInfraProvider(id, values) : Promise.resolve({ id, ok: true }) };
});

const fetchFixture = vi.fn(async (input: string, init: RequestInit) => {
  const url = new URL(input);
  if (url.origin !== "https://api.cloudflare.com" || new Headers(init.headers).get("authorization") !== "Bearer " + tokenValue)
    throw new Error("Unexpected provider or authentication");
  if (url.pathname === "/client/v4/user/tokens/verify") return Response.json({ success: true, result: { status: "active" } });
  if (url.pathname === "/client/v4/zones") return Response.json({ success: true, result: [{ id: "a".repeat(32), name: "example.test" }] });
  throw new Error("Unexpected provider endpoint");
});

let root: string;
beforeAll(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "mso-catalog-"));
  vi.stubEnv("OS_INFRA_STORE", path.join(root, "infra.json"));
  vi.stubEnv("OS_PUBLIC_ORIGIN", origin);
  vi.stubGlobal("fetch", fetchFixture);
  vi.resetModules();
  const { integrationManage } = await import("@/lib/infra/connection-manage");
  await integrationManage({ action: "user.create", confirm: true, user });
});
afterEach(() => { vi.clearAllMocks(); });
afterAll(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
  await rm(root, { recursive: true, force: true });
});

function post(body: object, token: string) {
  const headers = new Headers({ origin, "content-type": "application/json" });
  headers.set("authorization", "Bearer " + token);
  return new MsoRequest(origin + "/api/integrations/setup", { method: "POST", headers, body: JSON.stringify(body) });
}
async function create(row: typeof cases[number]) {
  const { integrationManage } = await import("@/lib/infra/connection-manage");
  const { provider, method, connection, source } = row;
  await integrationManage({ action: "connection.create", confirm: true, user, provider, connection, source, authMethod: method });
  return { user, provider, connection, method };
}

function exampleValues(provider: string, fields: { key: string; required: boolean; placeholder?: string }[]) {
  const examples: Record<string, string> = {
    apiUrl: "https://example.test/api", endpoint: "https://example.test/mcp",
    deployKey: "prod:example-cloud-123|synthetic", appId: "asdk_app_example",
    clientId: "test-client.apps.googleusercontent.com", mailOrderId: "order-example",
    botToken: provider === "telegram" ? "123456:" + tokenValue : tokenValue,
  };
  return Object.fromEntries(fields.filter(field => field.required).map(({ key, placeholder }) =>
    [key, examples[key] ?? (placeholder && !placeholder.includes("…") ? placeholder : tokenValue)]));
}

it.each(forms)("opens, validates, saves once and rejects replay for $provider / $method", async row => {
  const { openIntegrationSetup } = await import("@/lib/infra/setup-capability");
  const { POST } = await import("./route");
  const { credentialSnapshot } = await import("@/lib/infra/connection-service");
  const target = await create(row);
  const { token, setup } = await openIntegrationSetup(row.provider, "fixture", row.method, { user, connection: row.connection });
  const submit = (body: object) => POST(post(body, token));
  const schema = await submit({ action: "schema" });
  expect(await schema.json()).toMatchObject(target);
  const invalid = await submit({ action: "save", values: { unexpected: "bad" } });
  expect(invalid.status).toBe(400);
  const values = exampleValues(row.provider, setup.fields);
  const save = { action: "save", values };
  const res = await submit(save);
  expect(res.status).toBe(200);
  // Sign-in comes after the form, and the example custom API names no test path to probe.
  const local = row.method === "oauth2" || ["google-oauth-app", "mso-password", "custom-api"].includes(row.provider);
  expect(await res.json()).toEqual({ ok: true, provider: row.provider, verified: !local, configurationOnly: local });
  const stored = await credentialSnapshot(row.provider, { user, connection: row.connection });
  expect(stored.connection.values).toMatchObject(values);
  expect((await submit(save)).status).toBe(401);
  expect(fetchFixture).toHaveBeenCalledTimes(row.provider === "cloudflare" ? 2 : 0);
});

it.each(external)("keeps $provider / $source / $method consent off the direct form", async row => {
  const { openIntegrationSetup } = await import("@/lib/infra/setup-capability");
  const { resolveIntegration } = await import("@/lib/infra/connection-service");
  const { provider, connection } = await create(row);
  const target = { user, connection };
  await expect(openIntegrationSetup(provider, "fixture", row.method, target)).rejects.toMatchObject({
    code: row.googleConsent ? "google_use_native_authorization" : "external_secrets_forbidden",
  });
  if (row.source === "native-mcp") {
    const { execution } = await resolveIntegration(provider, target);
    expect(execution).toMatchObject({ route: "provider-mcp", authorization: "provider-client-owned", endpoint: expect.stringMatching(/^https:\/\//) });
    if (provider === "cloudflare") expect(execution.endpoint).toBe("https://mcp.cloudflare.com/mcp");
  }
  expect(fetchFixture).not.toHaveBeenCalled();
});

it("rejects changed setup bearers without spending the real grant", async () => {
  const { openIntegrationSetup } = await import("@/lib/infra/setup-capability");
  const { POST } = await import("./route");
  const { provider, connection } = await create({ ...forms.find(row => row.provider === "cloudflare")!, connection: "mutated-bearer" });
  const { token } = await openIntegrationSetup(provider, "fixture", "direct", { user, connection });
  const schema = (value: string) => POST(post({ action: "schema" }, value));
  await fc.assert(fc.asyncProperty(fc.integer({ min: 0, max: token.length - 1 }), fc.constantFrom("a", "-", "_", "9"),
    async (i, char) => {
      const changed = token.slice(0, i) + (token[i] === char ? "Z" : char) + token.slice(i + 1);
      expect((await schema(changed)).status).toBe(401);
    }), { seed: 527, numRuns: 100 });
  expect((await schema(token)).status).toBe(200);
  expect(fetchFixture).not.toHaveBeenCalled();
});
