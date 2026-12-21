import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

let root: string;
beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), "mso-store-provider-")); process.env.OS_INFRA_STORE = path.join(root, "infra.json"); vi.resetModules(); });
afterEach(async () => { delete process.env.OS_INFRA_STORE; await fs.rm(root, { recursive: true, force: true }); vi.resetModules(); });
const TOKEN = "synthetic_github_token_123456789";

async function fixture() {
  const { integrationManage } = await import("./connection-manage"), service = await import("./connection-service"), storage = await import("./connection-storage"), store = await import("./store");
  const manage = (input: Record<string, unknown>) => integrationManage({ confirm: true, ...input } as never);
  return { ...service, ...storage, ...store, manage };
}

it("keeps a self-hosted Convex row self-hosted when only its admin key is rotated", async () => {
  const { setInfraProvider, readInfraProvider } = await fixture();
  await setInfraProvider("convex", { apiUrl: "https://api.example.test", adminKey: "synthetic_admin_key_before_123" });
  await setInfraProvider("convex", { adminKey: "synthetic_admin_key_after_12345" });
  expect(await readInfraProvider("convex")).toEqual({ apiUrl: "https://api.example.test", adminKey: "synthetic_admin_key_after_12345", deploymentKind: "self-hosted" });
});

it("refuses to remove a connection other owners still share, and to write through the alias", async () => {
  const f = await fixture();
  for (const user of ["alice", "bob"]) await f.manage({ action: "user.create", user });
  await f.manage({ action: "connection.create", user: "alice", provider: "github", connection: "work", source: "direct", authMethod: "direct" });
  await f.withIntegrationSelection({ user: "alice", connection: "work" }, () => f.setInfraProvider("github", { apiKey: TOKEN }));
  await f.manage({ action: "connection.share", user: "alice", provider: "github", connection: "work", target: "bob" });
  await expect(f.withIntegrationSelection({ user: "alice", connection: "work" }, () => f.removeInfraProvider("github"))).rejects.toMatchObject({ code: "connection_has_shared_dependents", status: 409 });
  const alias = Object.keys((await f.readIntegrationState()).users.bob.connections.github)[0];
  await expect(f.withIntegrationSelection({ user: "bob", connection: alias }, () => f.setInfraProvider("github", { apiKey: TOKEN }))).rejects.toMatchObject({ code: "shared_alias_readonly", status: 409 });
  expect(await f.withIntegrationSelection({ user: "bob", connection: alias }, () => f.readInfraProvider("github"))).toMatchObject({ apiKey: TOKEN });
});

it("refuses to remove a Google OAuth app that connections still use", async () => {
  const f = await fixture();
  await f.manage({ action: "user.create", user: "alice" });
  await f.manage({ action: "connection.create", user: "alice", provider: "google-oauth-app", connection: "app", source: "direct" });
  await f.manage({ action: "connection.create", user: "alice", provider: "google-analytics", connection: "site", source: "direct" });
  await f.mutateIntegrationState((state) => { state.users.alice.connections["google-analytics"].site.values.appConnection = "app"; });
  await expect(f.withIntegrationSelection({ user: "alice", connection: "app" }, () => f.removeInfraProvider("google-oauth-app"))).rejects.toMatchObject({ code: "google_app_has_connections", status: 409 });
});

it("removes a Convex row still stored under the retired provider key", async () => {
  const f = await fixture();
  await f.manage({ action: "user.create", user: "alice" });
  await f.mutateIntegrationState((state) => {
    state.users.alice.connections["convex-cloud"] = { work: { id: "work", uid: "legacy-uid", label: "Work", provider: "convex-cloud", source: "direct", authMethod: "personal", scope: "account", revision: 1, values: { personalToken: "synthetic_personal_token" }, createdAt: 1, updatedAt: 1 } };
    state.users.alice.defaults["convex-cloud"] = "work";
  });
  await f.withIntegrationSelection({ user: "alice" }, () => f.removeInfraProvider("convex-cloud"));
  const alice = (await f.readIntegrationState()).users.alice;
  expect(alice.connections["convex-cloud"]).toEqual({});
  expect(alice.defaults).toEqual({});
});

it("lists every provider when one default is externally managed and another is ambiguous", async () => {
  const f = await fixture();
  await f.manage({ action: "user.create", user: "alice" });
  await f.setInfraProvider("vercel", { apiKey: "synthetic_vercel_token_123456" });
  await f.manage({ action: "connection.create", user: "alice", provider: "github", connection: "hosted", source: "composio", authMethod: "oauth2", makeDefault: true });
  for (const connection of ["one", "two"]) await f.manage({ action: "connection.create", user: "alice", provider: "linear", connection, source: "direct", authMethod: "direct" });
  await f.mutateIntegrationState((state) => { delete state.users.alice.defaults.linear; });
  const rows = Object.fromEntries((await f.listInfraProviders()).map((row) => [row.id, row]));
  expect(rows.vercel).toMatchObject({ configured: true });
  expect(rows.vercel).not.toHaveProperty("unavailable");
  expect(rows.github).toMatchObject({ configured: false, unavailable: "external_source_requires_own_executor" });
  expect(rows.linear).toMatchObject({ configured: false, unavailable: "connection_ambiguous" });
  await expect(f.withIntegrationSelection({ user: "nobody" }, () => f.listInfraProviders())).rejects.toMatchObject({ code: "user_not_found", status: 404 });
});

it("labels Convex rows by their stored method in the project view", async () => {
  const f = await fixture();
  await f.manage({ action: "user.create", user: "alice" });
  for (const [connection, authMethod] of [["cloud", "deployment"], ["home", "admin"]]) await f.manage({ action: "connection.create", user: "alice", provider: "convex", connection, source: "direct", authMethod });
  const kinds = (await f.projectProviderQuery()).providers.map((row) => [row.connection, row.kind]);
  expect(kinds).toEqual([["cloud", "cloud"], ["home", "self-hosted"]]);
});
