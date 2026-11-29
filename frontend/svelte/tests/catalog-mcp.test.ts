// MCP extension installer: reviewed catalogue, install validation, transport
// payload and controller recovery. Route mirrored here:
//   POST /api/v1/project-mcp  -> lib/mcp/project-mcp-service.ts -> project_mcp_manage
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BUILTIN_MCP, createMcpController, matchesMcpServer, mcpMessage, parseMcpMutation,
  parseMcpSnapshot, validateMcpInstall,
} from "../src/lib/catalog/catalog-mcp-api.ts";

function recorder(payload: unknown) {
  const seen = { calls: [] as Array<{ url: string; method: string; body: unknown }> };
  const fetcher: typeof fetch = async (input, init) => {
    seen.calls.push({
      url: String(input), method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    });
    return Response.json(payload);
  };
  return { seen, fetcher };
}

test("reviewed MCP catalogue mirrors the built-in plugins the host installs", () => {
  assert.deepEqual(BUILTIN_MCP.map((plugin) => plugin.id), ["si-coder", "batonly"]);
  assert.equal(BUILTIN_MCP.find((plugin) => plugin.id === "batonly")?.requiresConnection, true);
  assert.equal(BUILTIN_MCP.find((plugin) => plugin.id === "si-coder")?.transport, "stdio");
  assert.equal(BUILTIN_MCP.find((plugin) => plugin.id === "batonly")?.transport, "http");
});

test("MCP install validation matches the manage schema before a write", () => {
  assert.equal(validateMcpInstall({ server: "my-mcp", url: "https://service.example/mcp" }), null);
  assert.equal(validateMcpInstall({ server: "si", plugin: "si-coder" }), null);
  assert.match(validateMcpInstall({ server: "__proto__", url: "https://x.example" }) ?? "", /alias/);
  assert.match(validateMcpInstall({ server: "a", url: "http://x.example" }) ?? "", /HTTPS/);
  assert.match(validateMcpInstall({ server: "a", url: "https://x.example/?q=1" }) ?? "", /HTTPS/);
  assert.match(validateMcpInstall({ server: "a", url: "https://x.example", user: "ops" }) ?? "", /both/);
  assert.match(validateMcpInstall({ server: "a", plugin: "batonly" }) ?? "", /credential user/);
  assert.equal(validateMcpInstall({ server: "a", plugin: "batonly", user: "ops", connection: "bat" }), null);
  assert.match(validateMcpInstall({ server: "a", plugin: "si-coder", url: "https://x.example" }) ?? "", /resolves its own endpoint/);
});

test("MCP inspect and upsert/delete post the exact manage payload", async () => {
  const snapshot = {
    project: "@host", installationScope: "host", revision: "rev-1",
    servers: [{ name: "si", plugin: "si-coder", transport: "stdio", auth: "none" }],
  };
  const inspect = recorder(snapshot);
  const read = await createMcpController(() => {}, inspect.fetcher).refresh();
  assert.equal(read, undefined);
  assert.equal(inspect.seen.calls[0]?.url, "/api/v1/project-mcp");
  assert.deepEqual(inspect.seen.calls[0]?.body, { project: "@host", action: "inspect" });

  const upsert = recorder(null);
  upsert.fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { action?: string };
    upsert.seen.calls.push({ url: String(input), method: init?.method ?? "GET", body });
    return body.action === "inspect"
      ? Response.json(snapshot)
      : Response.json({ project: "@host", installationScope: "host", action: "upsert", server: "remote", revision: "rev-2" });
  }) as typeof fetch;
  const controller = createMcpController(() => {}, upsert.fetcher);
  await controller.refresh();
  await controller.install({ server: "remote", url: "https://service.example/mcp" });
  const upsertBody = upsert.seen.calls.find((call) => (call.body as { action?: string }).action === "upsert")?.body as Record<string, unknown>;
  assert.equal(upsertBody.action, "upsert");
  assert.equal(upsertBody.server, "remote");
  assert.equal(upsertBody.url, "https://service.example/mcp");
  assert.equal(upsertBody.revision, "rev-1");

  const remove = recorder(null);
  remove.fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { action?: string };
    remove.seen.calls.push({ url: String(input), method: init?.method ?? "GET", body });
    return body.action === "inspect"
      ? Response.json(snapshot)
      : Response.json({ project: "@host", installationScope: "host", action: "delete", server: "si", revision: "rev-2" });
  }) as typeof fetch;
  const removing = createMcpController(() => {}, remove.fetcher);
  await removing.refresh();
  await removing.remove("si");
  const deleteBody = remove.seen.calls.find((call) => (call.body as { action?: string }).action === "delete")?.body as Record<string, unknown>;
  assert.equal(deleteBody.action, "delete");
  assert.equal(deleteBody.server, "si");
  assert.equal("url" in deleteBody, false);
  assert.equal("plugin" in deleteBody, false);
});

test("MCP snapshots reject drift and messages stay bounded", () => {
  const snapshot = { project: "proj", installationScope: "project", revision: "r", servers: [{ name: "a", transport: "http", auth: "oauth" }] };
  assert.deepEqual(parseMcpSnapshot(snapshot), snapshot);
  assert.equal(parseMcpSnapshot({ ...snapshot, servers: [{ name: "a", transport: "carrier" }] }), null);
  assert.equal(parseMcpSnapshot({ ...snapshot, servers: [{ name: "" }] }), null);
  assert.equal(parseMcpSnapshot({ ...snapshot, revision: "" }), null);
  assert.equal(parseMcpMutation({ project: "p", server: "a", revision: "r", action: "install" }), null);
  assert.equal(parseMcpSnapshot(snapshot)?.installationScope, "project");
  assert.match(mcpMessage(403), /Owner role/);
  assert.match(mcpMessage(400, "MCP revision changed; inspect before editing"), /Refresh before installing/);
  assert.equal(mcpMessage(400, "raw internal detail").length <= 200, true);
  assert.equal(matchesMcpServer({ name: "si", transport: "stdio", auth: "none", plugin: "si-coder" }, "SI-CODER"), true);
  assert.equal(matchesMcpServer({ name: "si", transport: "stdio", auth: "none" }, "batonly"), false);
});

test("MCP controller keeps the last snapshot when a mutation fails", async () => {
  const states: Array<{ kind: string; error?: string | null; busy?: boolean; notice?: string | null }> = [];
  let phase = 0;
  const fetcher: typeof fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { action?: string };
    if (body.action === "inspect") {
      phase += 1;
      return Response.json({ project: "@host", installationScope: "host", revision: `rev-${phase}`, servers: [] });
    }
    return Response.json({ error: "MCP revision changed; inspect before editing" }, { status: 400 });
  };
  const controller = createMcpController((state) => states.push(state), fetcher);
  await controller.refresh();
  await controller.install({ server: "remote", url: "https://service.example/mcp" });
  const failed = states.at(-1);
  assert.equal(failed?.kind, "ready");
  assert.equal(failed?.busy, false);
  assert.match(failed?.error ?? "", /Refresh before installing/);
  controller.dispose();
});
