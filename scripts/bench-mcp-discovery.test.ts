import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { shortId } from "@/lib/host/project-identity";
import { discoveryClient, resource, summarize } from "./test-fixtures/mcp-discovery-client";
import { DiscoveryProvider, installProjects, primary, sibling } from "./test-fixtures/mcp-discovery";

const provider = new DiscoveryProvider();
vi.mock("@/lib/host/ssrf", async original => ({
  ...await original<object>(), safeProviderFetch: (url: string, init: RequestInit) => provider.post(url, init),
}));
vi.mock("@/lib/infra/connection-service", () => ({
  directConnectionValues: (kind: string, binding: { user: string; connection: string }) => provider.credentialsFor(kind, binding),
  resolveIntegration: async (_kind: string, binding: { user: string; connection: string }) => ({ user: binding.user, id: binding.connection, authMethod: "direct" }),
}));
// Benchmark MCP requests without unrelated standby listeners or durable chat transcript writes.
vi.mock("@/lib/agent/local-agent-standby", () => ({ ensureLocalAgentStandbyRuntime: async () => {} }));
vi.mock("@/lib/mcp/session-context", async original => ({
  ...await original<object>(), resolveMcpSession: async () => ({ conversationBound: false }),
}));

const home = await mkdtemp(join(tmpdir(), "mso-mcp-benchmark-"));
const root = join(home, "workspace");
await mkdir(root, { mode: 0o700 });
await installProjects(root);
const rootId = shortId(await realpath(root));
for (const [key, value] of Object.entries({
  HOME: home, OS_FS_READ_ROOTS: root, OS_FS_WRITE_ROOTS: root, OS_MCP_STORE: join(home, "mcp.json"),
  OS_MCP_ENABLED: "1", OS_MCP_MAX_SCOPE: "exec", MSO_MCP_CATALOG_MODE: "v3", OS_PUBLIC_ORIGIN: new URL(resource).origin,
  OS_AUDIT_LOG: "", OS_MCP_ACTIVITY_LOG: "", NEXT_PUBLIC_OS_DEMO: "0", OS_TENANCY_MODE: "legacy",
})) vi.stubEnv(key, value);
const { storeToken, flushTokenTouches } = await import("@/lib/mcp/store");
const { POST } = await import("@/app/mcp/route");
afterAll(async () => {
  await provider.close();
  await flushTokenTouches();
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});
async function mint(scope: "exec" | "read") {
  const token = randomUUID();
  await storeToken(token, { clientId: randomUUID(), label: "synthetic", scope, profile: "chatgpt", resource, allowedTools: ["mso_mcp"] });
  return token;
}

function scenarios(client: ReturnType<typeof discoveryClient>, query: boolean) {
  const { list, read, discover, denied } = client;
  const total = "read_invoice_total";
  const calls = () => provider.wire.filter(r => r.method === "tools/call").map(r => r.name);
  const methods = () => provider.wire.map(r => r.method);
  const fallback = ["server/discover", "initialize", "notifications/initialized"];
  return {
    async direct() {
      await read(total);
      expect(calls()).toEqual([total]);
    },
    async small_catalog() {
      provider.allowed = ["read_invoice_count", total];
      const matches = await discover("invoice total", query);
      expect(matches).toEqual([total]);
      await read(matches[0]);
      expect(calls()).toEqual([total]);
    },
    async unique() {
      const matches = await discover("invoice total", query);
      expect(matches).toEqual([total]);
      await read(matches[0]);
      expect(calls()).toEqual([total]);
    },
    async ambiguous() {
      expect(await discover("invoice", query)).toEqual(["read_invoice_count", total]);
      expect(calls()).toEqual([]);
    },
    async no_match() {
      expect(await discover("receipt history", query)).toEqual([]);
      expect(calls()).toEqual([]);
    },
    async incomplete() {
      provider.mode = "remote-pages";
      const page = await list(query ? { query: "invoice" } : {});
      expect(page.nextCursor).toBeTruthy();
      expect(page.tools.map(t => t.name)).toEqual(["read_invoice_count"]);
      if (query) {
        expect(page.selection?.status).toBe("incomplete");
        expect(page.selection?.name).toBeUndefined();
      }
      expect(methods()).toEqual(["server/discover", "tools/list"]);
    },
    async concurrent() {
      const [a, b] = await Promise.all([list(), list()]);
      expect(a.tools).toEqual(b.tools);
      expect(a.tools).toHaveLength(50);
      expect(calls()).toEqual([]);
      if (query) expect(methods()).toEqual(["server/discover", "tools/list"]);
    },
    async similar_projects() {
      await denied({ action: "tools", project: "atla" }, /exact project/);
      await denied({ action: "tools", project: sibling.project }, /server not found/);
      expect(methods()).toEqual([]);
      await read(total, primary);
      await read(total, sibling);
      expect(provider.wire.filter(r => r.method === "tools/call").map(r => r.connector)).toEqual([primary.server, sibling.server]);
    },
    async account_switch() {
      const first = await list({ limit: 1 });
      expect(first.tools[0].description).toBe("east-1");
      expect(first.nextCursor).toBeTruthy();
      provider.account = "west";
      await denied({ action: "tools", cursor: first.nextCursor }, /cursor/);
      const next = await list({ limit: 1 });
      expect(next.cached).toBe(false);
      expect(next.tools[0].description).toBe("west-1");
      await read(next.tools[0].name);
      expect(calls()).toEqual(["read_invoice_count"]);
    },
    async refresh() {
      const first = await list({ limit: 1 });
      expect(first.cached).toBe(false);
      provider.revision = 2;
      const stale = await list({ limit: 1 });
      expect(stale.cached).toBe(true);
      expect(stale.tools[0].description).toBe("east-1");
      const fresh = await list({ refresh: true, limit: 1 });
      expect(fresh.tools[0].description).toBe("east-2");
      expect((await list({ limit: 1 })).tools).toEqual(fresh.tools);
      expect(calls()).toEqual([]);
    },
    async permissions() {
      await denied({ action: "tools" }, /needs "exec"/, true);
      expect(methods()).toEqual([]);
      expect((await list({ limit: 100 })).tools).toHaveLength(75);
      provider.allowed = ["read_invoice_count"];
      expect((await list()).tools.map(t => t.name)).toEqual(provider.allowed);
      await denied({ action: "call", tool: total }, /not allowed/);
      expect(calls()).toEqual([]);
    },
    async legacy_mutation() {
      provider.mode = "legacy";
      provider.allowed = ["set_label"];
      await denied({ action: "call", tool: "set_label" }, /manual approval required/);
      expect(methods()).toEqual([...fallback, "tools/call"]);
      expect(calls()).toEqual(["set_label"]);
    },
    async legacy_sensitive() {
      provider.mode = "legacy";
      await denied({ action: "call", tool: "delete_invoice" }, /not allowed/);
      expect([[], fallback]).toContainEqual(methods());
    },
    async mismatch() {
      provider.mode = "mismatch";
      await denied({ action: "tools" }, /-32020/);
      expect(methods()).toEqual(["server/discover"]);
    },
  };
}

const mode = process.env.MSO_DISCOVERY_BENCH;
const rounds = mode ? 20 : 1;
const samples: Record<string, Parameters<typeof summarize>[0]> = {};
let reader: string;
beforeAll(async () => {
  reader = await mint("read");
  await provider.start();
});

const iterations = Array.from({ length: rounds }, (_, i) => i);
if (mode) iterations.unshift(-1);
it.each(iterations)("verifies synthetic MCP calls via POST /mcp and loopback HTTP, round %i", async i => {
  const client = discoveryClient(POST, provider, rootId, await mint("exec"), reader);
  const query = await client.supportsQuery();
  expect(query).toBe(mode !== "baseline");
  for (const [name, scenario] of Object.entries(scenarios(client, query))) {
    const sample = await client.measure(scenario);
    if (i >= 0) (samples[name] ??= []).push(sample);
  }
  if (mode && i === rounds - 1 && Object.values(samples).every(values => values.length === rounds)) {
    const rows = Object.fromEntries(Object.entries(samples).map(([name, values]) => [name, summarize(values)]));
    console.log("MCP_DISCOVERY " + JSON.stringify({ synthetic: true, mode, rounds, rows, totals: summarize(Object.values(samples).flat()) }));
  }
});
