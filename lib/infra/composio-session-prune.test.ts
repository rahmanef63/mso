import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/require-session", () => ({ getSessionContext: async () => ({ role: "owner", session: { device_id: "synthetic-owner" } }) }));
vi.mock("@/lib/host/audit-api", () => ({ audit: vi.fn() }));
let root: string;
beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), "mso-composio-prune-")); process.env.OS_INFRA_STORE = path.join(root, "infra.json"); vi.resetModules(); });
afterEach(async () => { delete process.env.OS_INFRA_STORE; vi.unstubAllGlobals(); await fs.rm(root, { recursive: true, force: true }); vi.resetModules(); });
const OLD = "ak_project_before_rotation", NEW = "ak_project_after_rotation";
const onDisk = () => fs.readFile(path.join(root, "composio-sessions.json"), "utf8");

async function fixture() {
  const { integrationManage } = await import("./connection-manage"), { withIntegrationSelection } = await import("./connection-service");
  const { setInfraProvider } = await import("./store"), { composioSessionForUser, composioConnectionScope } = await import("./composio-session");
  const { readIntegrationState } = await import("./connection-storage"), selection = { user: "alice", connection: "work" };
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ session_id: "trs_synthetic", mcp: { type: "http", url: "https://backend.composio.dev/tool_router/v3/trs_synthetic/mcp" } }), { status: 201 })));
  await integrationManage({ action: "user.create", user: "alice", confirm: true });
  await integrationManage({ action: "connection.create", ...selection, provider: "composio", source: "direct", authMethod: "project", confirm: true });
  const open = async (apiKey: string) => {
    await withIntegrationSelection(selection, () => setInfraProvider("composio", { apiKey }));
    const row = (await readIntegrationState()).users.alice.connections.composio.work;
    return composioSessionForUser({ values: { apiKey }, user: "alice", cacheScope: composioConnectionScope(row.uid, row.uid, row.revision) });
  };
  const remove = async () => {
    const { DELETE } = await import("@/app/api/v1/infra/providers/route"), { MsoRequest } = await import("@/lib/http/mso-fetch");
    const response = await DELETE(new MsoRequest("http://localhost/api/v1/infra/providers?id=composio&user=alice&connection=work", { method: "DELETE" }) as never);
    expect(response.status).toBe(200);
  };
  return { open, remove, manage: (action: string) => integrationManage({ action, ...selection, provider: "composio", confirm: true }) };
}

it("forgets the session holding a replaced key once a new one is opened, and reuses the live one", async () => {
  const { open } = await fixture();
  await open(OLD);
  expect(await onDisk()).toContain(OLD);
  await open(NEW);
  expect(await onDisk()).not.toContain(OLD);
  expect(await onDisk()).toContain(NEW);
});

it.each(["credential.delete", "connection.delete", "provider.remove"])("leaves no copy of the key behind after %s", async (action) => {
  const { open, manage, remove } = await fixture();
  await open(OLD);
  await (action === "provider.remove" ? remove() : manage(action));
  expect(await onDisk()).not.toContain(OLD);
});
