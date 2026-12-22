import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/lib/host/system-api", async (orig) => ({ ...((await orig()) as object), stats: async () => ({ uptime: 1_000 }), processes: async () => [] }));
vi.mock("@/lib/managed-apps/manager", async (orig) => ({ ...((await orig()) as object), listManagedApps: async () => [] }));
vi.mock("@/lib/camoufox/service", async (orig) => ({ ...((await orig()) as object), camoufoxStatus: async () => ({ installed: false, running: false, enabled: false }) }));

let root: string;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "mso-provider-list-"));
  vi.stubEnv("OS_INFRA_STORE", path.join(root, "infra.json")); vi.resetModules();
});
afterEach(async () => { vi.unstubAllEnvs(); vi.resetModules(); await fs.rm(root, { recursive: true, force: true }); });

type Row = { id: string; unavailable?: string };
it.each([
  ["infra_providers_list", (out: unknown) => out as Row[]],
  ["vps_status", (out: unknown) => (out as { infrastructure: Row[] }).infrastructure],
  ["connections_list", (out: unknown) => (out as { infrastructure: Row[] }).infrastructure],
])("%s still lists every provider when one default is managed externally", async (name, rowsOf) => {
  const { integrationManage } = await import("@/lib/infra/connection-manage");
  const manage = (input: Record<string, unknown>) => integrationManage({ confirm: true, ...input } as never);
  await manage({ action: "user.create", user: "alice" });
  await manage({ action: "connection.create", user: "alice", provider: "github", connection: "hosted", source: "composio", authMethod: "oauth2", makeDefault: true });
  const { TOOLS_BY_NAME } = await import("./tools");
  const { INFRA_PROVIDER_IDS } = await import("@/lib/infra");
  const rows = rowsOf(await TOOLS_BY_NAME.get(name)!.run({}, { scope: "read" } as never));
  expect(rows.map((row) => row.id)).toEqual([...INFRA_PROVIDER_IDS]);
  expect(rows.filter((row) => row.unavailable)).toMatchObject([{ id: "github", unavailable: "external_source_requires_own_executor" }]);
});
