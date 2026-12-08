import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  validateToken: vi.fn(),
  touchToken: vi.fn(async () => {}),
  getClient: vi.fn(),
  dispatch: vi.fn(async (): Promise<Record<string, unknown>> => ({ jsonrpc: "2.0", id: 1, result: {} })),
  clampScope: vi.fn((scope: "read" | "write" | "exec") => scope),
  rateLimited: vi.fn(() => false),
  rateLimitedUntrusted: vi.fn(() => false),
  mcpRequestOriginAllowed: vi.fn(() => true),
  mcpCorsHeaders: vi.fn(() => ({ "Access-Control-Allow-Origin": "https://chatgpt.com", Vary: "Origin" })),
  findOrCreateAgentSessionForConversation: vi.fn(),
}));

vi.mock("@/lib/mcp/store", () => ({
  validateToken: mocks.validateToken,
  touchToken: mocks.touchToken,
  getClient: mocks.getClient,
}));
vi.mock("@/lib/mcp/dispatch", () => ({
  dispatch: mocks.dispatch,
  isNotification: (body: unknown) => {
    const v = body as { id?: unknown; method?: unknown } | null;
    return Boolean(v && typeof v === "object" && !("id" in v) && typeof v.method === "string");
  },
  rpcError: (id: unknown, code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } }),
  UNAUTHORIZED: -32001,
  RATE_LIMITED: -32002,
}));
vi.mock("@/lib/mcp/scope", () => ({ mcpEnabled: () => true, clampScope: mocks.clampScope }));
vi.mock("@/lib/mcp/origin", () => ({
  publicOrigin: () => "https://mso.example.test",
  clientIp: () => "unknown",
  mcpRequestOriginAllowed: mocks.mcpRequestOriginAllowed,
  mcpCorsHeaders: mocks.mcpCorsHeaders,
}));
vi.mock("@/lib/host/limits-api", () => ({
  rateLimited: mocks.rateLimited,
  rateLimitedUntrusted: mocks.rateLimitedUntrusted,
}));
vi.mock("@/lib/mcp/capability-runtime", () => ({
  msoCapabilityRuntime: { list: () => [], invoke: vi.fn(async () => ({ content: [] })) },
}));
vi.mock("@/lib/agent/local-agent-standby", () => ({ ensureLocalAgentStandbyRuntime: vi.fn(async () => {}) }));
vi.mock("@/lib/mcp/tools", () => ({ TOOLS: [] }));
vi.mock("@/lib/mcp/toolset", () => ({ toolsetInfo: () => ({}) }));
vi.mock("@/lib/mcp/client-profile", () => ({ detectMcpToolProfile: () => "full" }));
vi.mock("@/lib/mcp/tool-contract", () => ({ visibleToolsForProfile: () => [] }));
vi.mock("@/lib/agent/session-store", () => ({
  findOrCreateAgentSessionForConversation: mocks.findOrCreateAgentSessionForConversation,
}));

function request(body: BodyInit, headers: Record<string, string> = {}) {
  return new Request("https://mso.example.test/mcp", {
    method: "POST",
    headers: { authorization: "Bearer live-token", "content-type": "application/json", "Mcp-Session-Id": "mso_test_session", ...headers },
    body,
  });
}

describe("/mcp post-bearer rate-limit isolation", () => {
  beforeEach(() => {
    mocks.validateToken.mockReset();
    mocks.touchToken.mockClear();
    mocks.getClient.mockReset().mockResolvedValue(null);
    mocks.dispatch.mockReset().mockResolvedValue({ jsonrpc: "2.0", id: 1, result: {} });
    mocks.clampScope.mockClear();
    mocks.rateLimited.mockClear().mockReturnValue(false);
    mocks.rateLimitedUntrusted.mockClear().mockReturnValue(false);
    mocks.mcpRequestOriginAllowed.mockClear().mockReturnValue(true);
    mocks.findOrCreateAgentSessionForConversation.mockReset().mockResolvedValue({ id: "20260901_100000_aabbccdd", source: "mcp" });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("does not let an exhausted shared anonymous IP bucket starve a valid bearer token", async () => {
    mocks.rateLimitedUntrusted.mockReturnValue(true);
    const token = { hash: "9".repeat(64), scope: "read" as const, clientId: "client-valid", label: "Valid bearer" };
    mocks.validateToken.mockResolvedValueOnce(token);
    const { POST } = await import("./route");

    const okRes = await POST(request(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })));
    expect(okRes.status).toBe(200);
    expect(mocks.rateLimitedUntrusted).not.toHaveBeenCalled();
    expect(mocks.rateLimited).toHaveBeenNthCalledWith(1, `mcp:tok:${token.hash}`, 120, 60_000);

    mocks.validateToken.mockResolvedValueOnce(null);
    const anonRes = await POST(request(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }), { authorization: "" }));
    expect(anonRes.status).toBe(429);
    expect(mocks.rateLimitedUntrusted).toHaveBeenCalledWith("mcp:ip:unknown", 240, 60_000);
  });

  it("rate limits valid bearer tokens by validated token hash without em dashes", async () => {
    const token = { hash: "8".repeat(64), scope: "read" as const, clientId: "client-limited", label: "Limited bearer" };
    mocks.validateToken.mockResolvedValueOnce(token);
    mocks.rateLimited.mockReturnValueOnce(true);
    const { POST } = await import("./route");

    const res = await POST(request(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })));
    expect(res.status).toBe(429);
    const body = await res.json();
    expect(body.error.message).not.toContain("\u2014");
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });
});
