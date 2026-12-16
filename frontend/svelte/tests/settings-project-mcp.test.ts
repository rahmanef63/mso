import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ApiError,
  PROJECT_MCP_HOST,
  PROJECT_MCP_MAX_SERVERS,
  applyProjectMcp,
  inspectProjectMcp,
  isValidProjectMcpAlias,
  normalizeProjectMcpUrl,
  parseProjectMcpInspect,
} from "../src/lib/settings/settings-project-mcp-api.ts";

const signal = new AbortController().signal;
const bridge = { surface: "web" as const, apiBaseOrigin: null };

const inspectBody = {
  project: "@host",
  installationScope: "host" as const,
  revision: "rev-abc123",
  servers: [
    { name: "sqlite", transport: "stdio", auth: "none" },
    { name: "batonly", transport: "stdio", auth: "integration", plugin: "batonly", credentialAuthority: "mso" },
    { name: "junk" },
    { transport: "stdio" },
  ],
};

test("aliases match the server-side rule exactly", () => {
  for (const alias of ["a", "sqlite", "my-server_1", "A.b-c_d", "a".repeat(64)]) {
    assert.equal(isValidProjectMcpAlias(alias), true, alias);
  }
  for (const alias of ["", "-leading", ".leading", "with space", "a".repeat(65), "sla/sh", "emoji🙂", "__proto__", "constructor", "prototype"]) {
    assert.equal(isValidProjectMcpAlias(alias), false, alias);
  }
});

test("normalizeProjectMcpUrl accepts only a bare https endpoint", () => {
  assert.equal(normalizeProjectMcpUrl("https://mcp.example.com/mcp"), "https://mcp.example.com/mcp");
  assert.equal(normalizeProjectMcpUrl("  https://mcp.example.com/mcp  "), "https://mcp.example.com/mcp");
  assert.equal(normalizeProjectMcpUrl("https://mcp.example.com"), "https://mcp.example.com/");
  for (const raw of [
    "", "   ", "http://mcp.example.com/mcp", "ftp://mcp.example.com",
    "https://user:pass@mcp.example.com/mcp", "https://mcp.example.com/mcp?a=1",
    "https://mcp.example.com/mcp#frag", "not a url", "javascript:alert(1)",
  ]) {
    assert.equal(normalizeProjectMcpUrl(raw), null, raw);
  }
});

test("parseProjectMcpInspect projects only public server fields", () => {
  const parsed = parseProjectMcpInspect(inspectBody);
  assert.equal(parsed.project, PROJECT_MCP_HOST);
  assert.equal(parsed.installationScope, "host");
  assert.equal(parsed.revision, "rev-abc123");
  assert.deepEqual(parsed.servers, [
    { name: "sqlite", transport: "stdio", auth: "none" },
    { name: "batonly", transport: "stdio", auth: "integration", plugin: "batonly", credentialAuthority: "mso" },
    { name: "junk", transport: "stdio", auth: "none" },
  ]);
});

test("parseProjectMcpInspect fails closed without a revision", () => {
  for (const payload of [null, [], "x", {}, { revision: "" }, { revision: 5 }]) {
    assert.throws(() => parseProjectMcpInspect(payload), (e: unknown) => e instanceof ApiError && e.status === 502, JSON.stringify(payload));
  }
});

test("inspectProjectMcp posts action=inspect with the exact project target", async () => {
  let body: unknown;
  const parsed = await inspectProjectMcp("  @host  ", signal, async (input, init) => {
    assert.equal(String(input), "/api/v1/project-mcp");
    assert.equal(init?.method, "POST");
    body = JSON.parse(String(init?.body));
    return Response.json(inspectBody);
  }, bridge);
  assert.deepEqual(body, { action: "inspect", project: "@host" });
  assert.equal(parsed.servers.length, 3);
});

test("inspectProjectMcp refuses an empty target before any request", async () => {
  let called = false;
  await assert.rejects(
    inspectProjectMcp("   ", signal, async () => { called = true; return Response.json(inspectBody); }, bridge),
    (e: unknown) => e instanceof ApiError && e.status === 400,
  );
  assert.equal(called, false);
});

test("applyProjectMcp sends revision, alias, and the normalized https url", async () => {
  let body: Record<string, unknown> | undefined;
  await applyProjectMcp(
    { project: "@host", revision: " rev-abc123 ", mutation: { action: "upsert", server: " sqlite ", url: " https://mcp.example.com/mcp " } },
    signal,
    async (_input, init) => {
      body = JSON.parse(String(init?.body));
      return Response.json(inspectBody);
    },
    bridge,
  );
  assert.deepEqual(body, { project: "@host", revision: "rev-abc123", action: "upsert", server: "sqlite", url: "https://mcp.example.com/mcp" });
});

test("applyProjectMcp forwards a reviewed plugin with its credential binding", async () => {
  let body: Record<string, unknown> | undefined;
  await applyProjectMcp(
    { project: "root/mso", revision: "rev-1", mutation: { action: "upsert", server: "batonly", plugin: "batonly", user: " rahman ", connection: " batonly-main " } },
    signal,
    async (_input, init) => {
      body = JSON.parse(String(init?.body));
      return Response.json({ ...inspectBody, project: "root/mso", installationScope: "project" });
    },
    bridge,
  );
  assert.deepEqual(body, { project: "root/mso", revision: "rev-1", action: "upsert", server: "batonly", plugin: "batonly", user: "rahman", connection: "batonly-main" });
});

test("applyProjectMcp validates before any request", async () => {
  const cases: Array<{ project: string; revision: string; mutation: Parameters<typeof applyProjectMcp>[0]["mutation"] }> = [
    { project: "  ", revision: "rev", mutation: { action: "delete", server: "x" } },
    { project: "@host", revision: "  ", mutation: { action: "delete", server: "x" } },
    { project: "@host", revision: "rev", mutation: { action: "delete", server: "__proto__" } },
    { project: "@host", revision: "rev", mutation: { action: "upsert", server: "x", url: "http://insecure.example/mcp" } },
    { project: "@host", revision: "rev", mutation: { action: "upsert", server: "x", plugin: "batonly" } },
    { project: "@host", revision: "rev", mutation: { action: "upsert", server: "x", plugin: "batonly", user: "rahman" } },
  ];
  for (const input of cases) {
    let called = false;
    await assert.rejects(
      applyProjectMcp(input, signal, async () => { called = true; return Response.json(inspectBody); }, bridge),
      (e: unknown) => e instanceof ApiError && e.status === 400,
      JSON.stringify(input),
    );
    assert.equal(called, false, JSON.stringify(input));
  }
});

test("applyProjectMcp falls back to an empty revision when the write cannot re-read", async () => {
  const result = await applyProjectMcp(
    { project: "@host", revision: "rev-1", mutation: { action: "delete", server: "sqlite" } },
    signal,
    async () => Response.json({ action: "delete", server: "sqlite", revision: "rev-2" }),
    bridge,
  );
  assert.deepEqual(result, { project: "@host", installationScope: "host", revision: "", servers: [] });
  assert.equal(PROJECT_MCP_MAX_SERVERS, 16);
});
