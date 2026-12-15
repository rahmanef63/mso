import { describe, expect, it } from "vitest";
import { validateMcpRequest, modernMcpResult, decodeMcpHeader, isCacheableMcpMethod } from "./modern-http";
const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} };
const req = (extra = {}) => new Request("https://mso.test/mcp", { method: "POST", headers: { "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "tools/call", "Mcp-Name": "weather", ...extra } });
const bare = (headers: Record<string, string> = {}) => new Request("https://mso.test/mcp", { method: "POST", headers });
const body = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "weather", _meta: meta } };
const b64 = (value: string) => "=?base64?" + Buffer.from(value).toString("base64") + "?=";
const initBody = (params: Record<string, unknown> = {}) => ({
  jsonrpc: "2.0", id: 1, method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "probe", version: "1" }, ...params },
});

describe("modern MCP HTTP", () => {
  it("validates each independent request, header equality and required capabilities", () => {
    expect(validateMcpRequest(req(), body)).toEqual({ modern: true });
    expect(validateMcpRequest(req({ "Mcp-Name": "other" }), body).error).toMatchObject({ error: { code: -32020 } });
    expect(validateMcpRequest(req(), { ...body, params: { name: "weather", _meta: {} } }).error).toMatchObject({ error: { code: -32602 } });
    expect(validateMcpRequest(req({ "MCP-Protocol-Version": "2099-01-01" }), body).error).toMatchObject({ error: { code: -32022, data: { requested: "2099-01-01" } } });
    expect(validateMcpRequest(new Request("https://mso.test/mcp"), { ...body, params: { _meta: { ...meta, "io.modelcontextprotocol/protocolVersion": "2099-01-01" } } }).error).toMatchObject({ error: { code: -32022 } });
    for (const invalid of [null, [], "tools/list", { method: "tools/list", params: [] }]) expect(validateMcpRequest(req(), invalid).error).toBeDefined();
  });

  it("returns diagnostic -32020 mismatches for protocol version, method, and name", () => {
    const mismatch = (request: Request, rpcBody: unknown, message: string, data: Record<string, unknown>) => {
      expect(validateMcpRequest(request, rpcBody)).toMatchObject({
        modern: false, error: { error: { code: -32020, message, data } },
      });
    };
    mismatch(req({ "MCP-Protocol-Version": "2025-06-18" }), body,
      "MCP protocol version header does not match the request body",
      { mismatch: "protocol_version", header: "2025-06-18", body: "2026-07-28" });
    mismatch(bare({ "Mcp-Method": "tools/call", "Mcp-Name": "weather" }), body,
      "MCP protocol version header does not match the request body",
      { mismatch: "protocol_version", header: null, body: "2026-07-28" });

    const listBody = { jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: meta } };
    mismatch(req(), listBody,
      "Mcp-Method header does not match the request body",
      { mismatch: "method", header: "tools/call", body: "tools/list" });
    mismatch(bare({ "MCP-Protocol-Version": "2026-07-28" }), listBody,
      "Mcp-Method header does not match the request body",
      { mismatch: "method", header: null, body: "tools/list" });
    mismatch(req({ "Mcp-Method": b64("tools/call") }), listBody,
      "Mcp-Method header does not match the request body",
      { mismatch: "method", header: "tools/call", body: "tools/list" });

    mismatch(req({ "Mcp-Name": "other" }), body,
      "Mcp-Name header does not match the request body",
      { mismatch: "name", header: "other", body: "weather" });
    mismatch(bare({ "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "tools/call" }), body,
      "Mcp-Name header does not match the request body",
      { mismatch: "name", header: null, body: "weather" });
    mismatch(req({ "Mcp-Name": "=?base64?bad!?=" }), body,
      "Mcp-Name header does not match the request body",
      { mismatch: "name", header: null, body: "weather" });
    mismatch(req({ "Mcp-Method": "resources/read", "Mcp-Name": "ui://other" }),
      { jsonrpc: "2.0", id: 1, method: "resources/read", params: { uri: "ui://mso/a", _meta: meta } },
      "Mcp-Name header does not match the request body",
      { mismatch: "name", header: "ui://other", body: "ui://mso/a" });
    mismatch(req({ "Mcp-Method": "prompts/get", "Mcp-Name": "other" }),
      { jsonrpc: "2.0", id: 1, method: "prompts/get", params: { name: "starter", _meta: meta } },
      "Mcp-Name header does not match the request body",
      { mismatch: "name", header: "other", body: "starter" });
    mismatch(req(), { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: 42, _meta: meta } },
      "Mcp-Name header does not match the request body",
      { mismatch: "name", header: "weather", body: null });
  });

  it("normalizes whitespace, empty and sentinel-encoded headers", () => {
    expect(validateMcpRequest(bare({
      "MCP-Protocol-Version": "  2026-07-28  ",
      "Mcp-Method": "  tools/call  ",
      "Mcp-Name": "  weather  ",
    }), body)).toEqual({ modern: true });
    expect(validateMcpRequest(bare({
      "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": b64("tools/call"), "Mcp-Name": b64("weather"),
    }), body)).toEqual({ modern: true });
    expect(validateMcpRequest(bare({ "MCP-Protocol-Version": "" }),
      { jsonrpc: "2.0", id: 1, method: "tools/list" })).toEqual({ modern: false });
    expect(validateMcpRequest(bare({
      "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "", "Mcp-Name": "weather",
    }), body).error).toMatchObject({ error: { code: -32020 } });
    expect(validateMcpRequest(req({ "Mcp-Method": "=?base64?bad!?=" }), body).error).toMatchObject({
      error: { code: -32020, data: { mismatch: "method", header: null, body: "tools/call" } },
    });
  });

  it("keeps the initialize handshake asymmetric across header and _meta eras", () => {
    expect(validateMcpRequest(bare(), initBody())).toEqual({ modern: false });
    expect(validateMcpRequest(bare({ "MCP-Protocol-Version": "2026-07-28" }), initBody())).toEqual({ modern: false });
    expect(validateMcpRequest(bare({ "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "initialize" }),
      initBody({ protocolVersion: "2026-07-28", _meta: meta }))).toEqual({ modern: true });
    expect(validateMcpRequest(bare({ "MCP-Protocol-Version": "2026-07-28" }),
      initBody({ protocolVersion: "2026-07-28", _meta: meta })).error).toMatchObject({
      error: { code: -32020, data: { mismatch: "method", header: null, body: "initialize" } },
    });
    expect(validateMcpRequest(bare({ "Mcp-Method": "initialize" }),
      initBody({ protocolVersion: "2026-07-28", _meta: meta })).error).toMatchObject({
      error: { code: -32020, data: { mismatch: "protocol_version", header: null, body: "2026-07-28" } },
    });
  });

  it("classifies cacheable methods for HTTP Cache-Control alignment", () => {
    for (const method of ["server/discover", "tools/list", "prompts/list", "resources/list", "resources/read", "resources/templates/list"]) {
      expect(isCacheableMcpMethod(method)).toBe(true);
    }
    for (const method of ["initialize", "notifications/initialized", "tools/call", "prompts/get", "", undefined]) {
      expect(isCacheableMcpMethod(method)).toBe(false);
    }
  });

  it("decodes sentinels and decorates only result envelopes", () => {
    expect(decodeMcpHeader("=?base64?" + Buffer.from(" hello 世界 ").toString("base64") + "?=")).toBe(" hello 世界 ");
    expect(decodeMcpHeader("=?base64?bad!?=")).toBeNull();
    expect(modernMcpResult({ result: { content: [] } }, "1", "tools/call").result).toMatchObject({ resultType: "complete" });
    expect(modernMcpResult({ error: { code: -32601 } }, "1", "tools/list")).toEqual({ error: { code: -32601 } });
  });

  it("adds 2026-07-28 cache metadata only to cacheable results and preserves explicit hints", () => {
    expect(modernMcpResult({ result: { tools: [] } }, "1", "tools/list").result).toMatchObject({
      resultType: "complete", ttlMs: 60_000, cacheScope: "private",
    });
    expect(modernMcpResult({ result: { contents: [] } }, "1", "resources/read").result).toMatchObject({
      resultType: "complete", ttlMs: 60_000, cacheScope: "private",
    });
    expect(modernMcpResult({ result: { ttlMs: 30_000, cacheScope: "public" } }, "1", "server/discover").result).toMatchObject({
      ttlMs: 30_000, cacheScope: "public",
    });
    expect(modernMcpResult({ result: { structuredContent: {} } }, "1", "tools/call").result).not.toHaveProperty("ttlMs");
    expect(modernMcpResult({ result: { structuredContent: {} } }, "1", "tools/call").result).not.toHaveProperty("cacheScope");
  });
});
