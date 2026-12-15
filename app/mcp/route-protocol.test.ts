import { beforeEach, describe, expect, it, vi } from "vitest";

const MODERN = "2026-07-28";
const meta = { "io.modelcontextprotocol/protocolVersion": MODERN, "io.modelcontextprotocol/clientCapabilities": {} };
const b64 = (value: string) => "=?base64?" + Buffer.from(value).toString("base64") + "?=";
const mocks = vi.hoisted(() => ({
  validateToken: vi.fn(), touchToken: vi.fn(async () => {}), getClient: vi.fn(),
  dispatch: vi.fn(async (rpc: { id?: unknown; method?: string; params?: Record<string, unknown> }): Promise<Record<string, unknown>> => {
    const rpcMeta = (rpc.params?._meta ?? {}) as Record<string, unknown>;
    const modern = rpcMeta["io.modelcontextprotocol/protocolVersion"] === "2026-07-28";
    const id = rpc.id ?? null;
    if (modern && rpc.method === "initialize") return { jsonrpc: "2.0", id, error: { code: -32601, message: "initialize is only supported in the legacy MCP era" } };
    if (rpc.method === "initialize") return { jsonrpc: "2.0", id, result: { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "mso", version: "1.15.4" } } };
    if (rpc.method === "tools/list") return { jsonrpc: "2.0", id, result: { tools: [] } };
    if (rpc.method === "tools/call") return { jsonrpc: "2.0", id, result: { content: [] } };
    if (rpc.method === "resources/read") return { jsonrpc: "2.0", id, result: { contents: [] } };
    return { jsonrpc: "2.0", id, result: {} };
  }),
  clampScope: vi.fn((scope: "read" | "write" | "exec") => scope),
  rateLimited: vi.fn(() => false), rateLimitedUntrusted: vi.fn(() => false),
  mcpRequestOriginAllowed: vi.fn(() => true),
  mcpCorsHeaders: vi.fn(() => ({ "Access-Control-Allow-Origin": "https://chatgpt.com", Vary: "Origin" })),
  findOrCreateAgentSessionForConversation: vi.fn(),
}));
vi.mock("@/lib/mcp/store", () => ({ validateToken: mocks.validateToken, touchToken: mocks.touchToken, getClient: mocks.getClient }));
vi.mock("@/lib/mcp/dispatch", () => ({
  dispatch: mocks.dispatch,
  isNotification: (body: unknown) => { const v = body as { id?: unknown; method?: unknown } | null; return Boolean(v && typeof v === "object" && !("id" in v) && typeof v.method === "string"); },
  rpcError: (id: unknown, code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } }),
  UNAUTHORIZED: -32001, RATE_LIMITED: -32002,
}));
vi.mock("@/lib/mcp/scope", () => ({ mcpEnabled: () => true, clampScope: mocks.clampScope }));
vi.mock("@/lib/mcp/origin", () => ({ publicOrigin: () => "https://mso.example.test", clientIp: () => "127.0.0.1", mcpRequestOriginAllowed: mocks.mcpRequestOriginAllowed, mcpCorsHeaders: mocks.mcpCorsHeaders }));
vi.mock("@/lib/host/limits-api", () => ({ rateLimited: mocks.rateLimited, rateLimitedUntrusted: mocks.rateLimitedUntrusted }));
vi.mock("@/lib/mcp/capability-runtime", () => ({ msoCapabilityRuntime: { list: () => [], invoke: vi.fn(async () => ({ content: [] })) } }));
vi.mock("@/lib/mcp/tools", () => ({ TOOLS: [] }));
vi.mock("@/lib/mcp/toolset", () => ({ toolsetInfo: () => ({}), MCP_SERVER_VERSION: "1.15.4" }));
vi.mock("@/lib/mcp/client-profile", () => ({ detectMcpToolProfile: () => "full" }));
vi.mock("@/lib/mcp/tool-contract", () => ({ visibleToolsForProfile: () => [] }));
vi.mock("@/lib/agent/session-store", () => ({ findOrCreateAgentSessionForConversation: mocks.findOrCreateAgentSessionForConversation, getAgentSession: vi.fn() }));
vi.mock("@/lib/agent/local-agent-standby", () => ({ ensureLocalAgentStandbyRuntime: vi.fn(async () => {}) }));

function request(body: BodyInit, headers: Record<string, string> = {}) {
  return new Request("https://mso.example.test/mcp", { method: "POST", headers: { authorization: "Bearer live-token", "content-type": "application/json", "Mcp-Session-Id": "mso_test_session", ...headers }, body, duplex: "half" } as RequestInit & { duplex: "half" });
}
const token = () => ({ hash: "1".repeat(64), scope: "read", clientId: "client-protocol", label: "Protocol" });
const initialize = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "probe", version: "1" } } };

describe("/mcp protocol boundary", () => {
  beforeEach(() => {
    mocks.validateToken.mockReset(); mocks.touchToken.mockClear(); mocks.getClient.mockReset().mockResolvedValue(null); mocks.dispatch.mockClear();
    mocks.clampScope.mockClear(); mocks.rateLimited.mockClear().mockReturnValue(false); mocks.rateLimitedUntrusted.mockClear().mockReturnValue(false);
    mocks.mcpRequestOriginAllowed.mockClear().mockReturnValue(true); mocks.mcpCorsHeaders.mockClear().mockReturnValue({ "Access-Control-Allow-Origin": "https://chatgpt.com", Vary: "Origin" });
    mocks.findOrCreateAgentSessionForConversation.mockReset().mockResolvedValue({ id: "20260901_100000_aabbccdd", source: "mcp" });
  });
  it("answers trusted browser preflight with the MCP authorization headers", async () => {
    const { OPTIONS } = await import("./route");
    const res = await OPTIONS(new Request("https://mso.example.test/mcp", { method: "OPTIONS", headers: { origin: "https://chatgpt.com" } }));
    expect(res.status).toBe(204); expect(res.headers.get("access-control-allow-origin")).toBe("https://chatgpt.com"); expect(mocks.mcpRequestOriginAllowed).toHaveBeenCalledOnce();
  });
  it("rejects a browser Origin that fails the Streamable HTTP boundary before auth", async () => {
    mocks.mcpRequestOriginAllowed.mockReturnValueOnce(false);
    const getReader = vi.fn(() => { throw new Error("body must not be read"); });
    const req = { headers: new Headers({ authorization: "Bearer live-token", origin: "https://evil.example" }), body: { getReader } } as unknown as Request;
    const { POST } = await import("./route");
    const res = await POST(req);
    expect(res.status).toBe(403); expect(getReader).not.toHaveBeenCalled(); expect(mocks.validateToken).not.toHaveBeenCalled(); expect(mocks.dispatch).not.toHaveBeenCalled();
  });
  it("rejects modern metadata missing required clientCapabilities", async () => {
    mocks.validateToken.mockResolvedValueOnce({ hash: "2".repeat(64), scope: "read", clientId: "client-modern-probe", label: "Modern probe" });
    const { POST } = await import("./route");
    const res = await POST(request(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "server/discover", params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } } }), { "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "server/discover" }));
    expect(res.status).toBe(400); expect(mocks.dispatch).not.toHaveBeenCalled();
  });
  it("adds modern cache hints to resources/read at the HTTP boundary", async () => {
    mocks.validateToken.mockResolvedValueOnce({ hash: "3".repeat(64), scope: "read", clientId: "client-modern-cache", label: "Modern cache" });
    mocks.dispatch.mockResolvedValueOnce({ jsonrpc: "2.0", id: 1, result: { contents: [] } });
    const { POST } = await import("./route");
    const uri = "ui://mso/block-v5.html";
    const res = await POST(request(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "resources/read", params: { uri, _meta: meta } }), { "MCP-Protocol-Version": MODERN, "Mcp-Method": "resources/read", "Mcp-Name": uri }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ result: { resultType: "complete", ttlMs: 60_000, cacheScope: "private", contents: [] } });
    expect(res.headers.get("cache-control")).toBe("private, max-age=60"); expect(res.headers.get("vary")).toBe("Authorization, Origin");
  });
  it("rejects an unsupported MCP-Protocol-Version before dispatch", async () => {
    mocks.validateToken.mockResolvedValueOnce(token());
    const { POST } = await import("./route");
    const res = await POST(request(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }), { "MCP-Protocol-Version": "2099-01-01" }));
    expect(res.status).toBe(400); expect(mocks.dispatch).not.toHaveBeenCalled();
  });
  it("returns 405 for the optional Streamable HTTP SSE listener when MSO does not expose one", async () => {
    const { GET } = await import("./route");
    const res = await GET(new Request("https://mso.example.test/mcp", { headers: { accept: "text/event-stream" } }));
    expect(res.status).toBe(405); expect(res.headers.get("allow")).toBe("POST");
  });
  it("negotiates legacy initialize even when the client probes with a modern header", async () => {
    mocks.validateToken.mockResolvedValue(token());
    const { POST } = await import("./route");
    const probes: Array<Record<string, string>> = [{}, { "MCP-Protocol-Version": MODERN }];
    for (const headers of probes) {
      const res = await POST(request(JSON.stringify(initialize), headers));
      expect(res.status).toBe(200); expect(await res.json()).toMatchObject({ result: { protocolVersion: "2025-06-18" } }); expect(res.headers.get("cache-control")).toBe("no-store");
    }
    expect(mocks.dispatch).toHaveBeenCalledTimes(2);
  });
  it("rejects modern initialize with 404 and no-store", async () => {
    mocks.validateToken.mockResolvedValue(token());
    const { POST } = await import("./route");
    const res = await POST(request(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: MODERN, _meta: meta } }), { "MCP-Protocol-Version": MODERN, "Mcp-Method": "initialize" }));
    expect(res.status).toBe(404); expect(await res.json()).toMatchObject({ error: { code: -32601 } }); expect(res.headers.get("cache-control")).toBe("no-store"); expect(mocks.dispatch).toHaveBeenCalledOnce();
  });
  it("accepts notifications/initialized with 202 and no-store", async () => {
    mocks.validateToken.mockResolvedValue(token());
    const { POST } = await import("./route");
    const res = await POST(request(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })));
    expect(res.status).toBe(202); expect(res.headers.get("cache-control")).toBe("no-store"); expect(mocks.dispatch).not.toHaveBeenCalled();
  });
  it("serves legacy tools/list with no-store and echoes the transport session", async () => {
    mocks.validateToken.mockResolvedValue(token());
    const { POST } = await import("./route");
    const res = await POST(request(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }), { "MCP-Protocol-Version": "2025-06-18" }));
    expect(res.status).toBe(200); expect(await res.json()).toMatchObject({ result: { tools: [] } }); expect(res.headers.get("cache-control")).toBe("no-store"); expect(res.headers.get("mcp-session-id")).toBe("mso_test_session");
  });
  it("serves modern tools/list with private cache headers", async () => {
    mocks.validateToken.mockResolvedValue(token());
    const { POST } = await import("./route");
    const res = await POST(request(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: meta } }), { "MCP-Protocol-Version": MODERN, "Mcp-Method": "tools/list" }));
    expect(res.status).toBe(200); expect(await res.json()).toMatchObject({ result: { resultType: "complete", ttlMs: 60_000, cacheScope: "private", tools: [] } });
    expect(res.headers.get("cache-control")).toBe("private, max-age=60"); expect(res.headers.get("vary")).toBe("Authorization, Origin"); expect(res.headers.get("mcp-session-id")).toBeNull();
  });
  it("accepts modern tools/call with trimmed and base64-encoded headers but keeps no-store", async () => {
    mocks.validateToken.mockResolvedValue(token());
    const { POST } = await import("./route");
    const res = await POST(request(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "weather", arguments: {}, _meta: meta } }), { "MCP-Protocol-Version": ` ${MODERN} `, "Mcp-Method": " tools/call ", "Mcp-Name": b64("weather") }));
    expect(res.status).toBe(200); expect(await res.json()).toMatchObject({ result: { resultType: "complete", content: [] } }); expect(res.headers.get("cache-control")).toBe("no-store"); expect(mocks.dispatch).toHaveBeenCalledOnce();
  });
  const mismatches: Array<[string, Record<string, string>, Record<string, unknown>]> = [
    ["missing Mcp-Method", { "MCP-Protocol-Version": MODERN, "Mcp-Name": "weather" }, { mismatch: "method", header: null, body: "tools/call" }],
    ["mismatched Mcp-Method", { "MCP-Protocol-Version": MODERN, "Mcp-Method": "tools/list", "Mcp-Name": "weather" }, { mismatch: "method", header: "tools/list", body: "tools/call" }],
    ["mismatched MCP-Protocol-Version", { "MCP-Protocol-Version": "2025-06-18", "Mcp-Method": "tools/call", "Mcp-Name": "weather" }, { mismatch: "protocol_version", header: "2025-06-18", body: MODERN }],
    ["missing Mcp-Name", { "MCP-Protocol-Version": MODERN, "Mcp-Method": "tools/call" }, { mismatch: "name", header: null, body: "weather" }],
    ["mismatched Mcp-Name", { "MCP-Protocol-Version": MODERN, "Mcp-Method": "tools/call", "Mcp-Name": "other" }, { mismatch: "name", header: "other", body: "weather" }],
    ["encoded mismatched Mcp-Name", { "MCP-Protocol-Version": MODERN, "Mcp-Method": "tools/call", "Mcp-Name": b64("other") }, { mismatch: "name", header: "other", body: "weather" }],
  ];
  it.each(mismatches)("rejects tools/call with %s as diagnostic -32020", async (_label, headers, data) => {
    mocks.validateToken.mockResolvedValue(token());
    const { POST } = await import("./route");
    const res = await POST(request(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "weather", arguments: {}, _meta: meta } }), headers));
    expect(res.status).toBe(400); expect(await res.json()).toMatchObject({ error: { code: -32020, data } }); expect(res.headers.get("cache-control")).toBe("no-store"); expect(mocks.dispatch).not.toHaveBeenCalled();
  });
  it("reuses Mcp-Session-Id across legacy requests", async () => {
    mocks.validateToken.mockResolvedValue(token());
    const { POST } = await import("./route");
    const init = await POST(request(JSON.stringify(initialize)));
    expect(init.status).toBe(200);
    const sessionId = init.headers.get("mcp-session-id");
    expect(sessionId).toBeTruthy();
    const callBody = JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "weather", arguments: {} } });
    const list = await POST(request(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }), { "Mcp-Session-Id": sessionId! }));
    const callA = await POST(request(callBody, { "Mcp-Session-Id": sessionId! }));
    const callB = await POST(request(callBody, { "Mcp-Session-Id": sessionId! }));
    expect(list.headers.get("mcp-session-id")).toBe(sessionId); expect(callA.headers.get("mcp-session-id")).toBe(sessionId); expect(callB.headers.get("mcp-session-id")).toBe(sessionId);
    const hashes = mocks.findOrCreateAgentSessionForConversation.mock.calls.map((entry) => entry[1]);
    expect(hashes).toHaveLength(2); expect(hashes[0]).toBe(hashes[1]);
  });
  it("serves five concurrent POST /mcp requests independently", async () => {
    mocks.validateToken.mockResolvedValue(token());
    const { POST } = await import("./route");
    const list = (id: number) => POST(request(JSON.stringify({ jsonrpc: "2.0", id, method: "tools/list", params: { _meta: meta } }), { "MCP-Protocol-Version": MODERN, "Mcp-Method": "tools/list" }));
    const call = (id: number) => POST(request(JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "weather", arguments: {}, _meta: meta } }), { "MCP-Protocol-Version": MODERN, "Mcp-Method": "tools/call", "Mcp-Name": "weather" }));
    const responses = await Promise.all([list(1), call(2), list(3), call(4), list(5)]);
    expect(responses.map((res) => res.status)).toEqual([200, 200, 200, 200, 200]);
    expect((await Promise.all(responses.map((res) => res.json()))).map((payload) => payload.id)).toEqual([1, 2, 3, 4, 5]);
    expect(responses.map((res) => res.headers.get("cache-control"))).toEqual(["private, max-age=60", "no-store", "private, max-age=60", "no-store", "private, max-age=60"]);
  });
  it("keeps no-store on modern errors and auth failures", async () => {
    const { POST } = await import("./route");
    mocks.validateToken.mockResolvedValueOnce(null);
    const unauthorized = await POST(request(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: meta } }), { "MCP-Protocol-Version": MODERN, "Mcp-Method": "tools/list" }));
    expect(unauthorized.status).toBe(401); expect(unauthorized.headers.get("cache-control")).toBe("no-store");
    mocks.validateToken.mockResolvedValue(token());
    mocks.dispatch.mockResolvedValueOnce({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "bad" } });
    const failed = await POST(request(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: meta } }), { "MCP-Protocol-Version": MODERN, "Mcp-Method": "tools/list" }));
    expect(failed.status).toBe(200); expect(failed.headers.get("cache-control")).toBe("no-store");
    mocks.dispatch.mockResolvedValueOnce({ jsonrpc: "2.0", id: 1, result: { error: { code: -32603 } } });
    const nested = await POST(request(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "resources/list", params: { _meta: meta } }), { "MCP-Protocol-Version": MODERN, "Mcp-Method": "resources/list" }));
    expect(nested.headers.get("cache-control")).toBe("no-store");
  });
});
