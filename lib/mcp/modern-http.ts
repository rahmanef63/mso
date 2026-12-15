import { MCP_PROTOCOL_LATEST, MCP_PROTOCOLS } from "./protocol";
import type { RpcRequest } from "./dispatch-types";
const VERSION = "io.modelcontextprotocol/protocolVersion";
const CAPABILITIES = "io.modelcontextprotocol/clientCapabilities";
const object = (v: unknown): v is Record<string, unknown> => Boolean(v && typeof v === "object" && !Array.isArray(v));
const trimmedHeader = (req: Request, name: string): string | undefined => {
  const value = req.headers.get(name)?.trim();
  return value ? value : undefined;
};
export function decodeMcpHeader(value: string | null): string | null {
  if (value === null || !value.startsWith("=?base64?") || !value.endsWith("?=")) return value;
  const data = value.slice(9, -2);
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data)) return null;
  try { return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(data, "base64")); } catch { return null; }
}
export function validateMcpRequest(req: Request, body: unknown): { modern: boolean; error?: Record<string, unknown> } {
  const rpc = object(body) ? body as RpcRequest : {};
  const fail = (code: number, message: string, data?: unknown) => ({ modern: false, error: { jsonrpc: "2.0", id: rpc.id ?? null, error: { code, message, ...(data ? { data } : {}) } } });
  if (!object(body) || (rpc.jsonrpc !== undefined && rpc.jsonrpc !== "2.0") || typeof rpc.method !== "string" || !rpc.method ||
    rpc.params !== undefined && !object(rpc.params) || rpc.id !== undefined && rpc.id !== null && !["number", "string"].includes(typeof rpc.id)) return fail(-32600, "invalid JSON-RPC request");
  if (rpc.method === "tools/call" && rpc.params?.arguments !== undefined && !object(rpc.params.arguments)) return fail(-32602, "tool arguments must be an object");
  const header = trimmedHeader(req, "MCP-Protocol-Version");
  const rawMethod = trimmedHeader(req, "Mcp-Method");
  const methodHeader = rawMethod === undefined ? undefined : decodeMcpHeader(rawMethod);
  const rawName = trimmedHeader(req, "Mcp-Name");
  const decodedName = rawName === undefined ? undefined : decodeMcpHeader(rawName);
  const meta = rpc.params?._meta;
  const version = object(meta) ? meta[VERSION] : undefined;
  // A legacy initialize may probe with a modern header; only modern _meta opts into the modern era.
  const modern = version === MCP_PROTOCOL_LATEST || (rpc.method !== "initialize" && header === MCP_PROTOCOL_LATEST);
  if (header && !(MCP_PROTOCOLS as readonly string[]).includes(header) && rpc.method !== "initialize") return fail(-32022, "unsupported MCP protocol version", { supported: [...MCP_PROTOCOLS], requested: header });
  if (version !== undefined && !(MCP_PROTOCOLS as readonly unknown[]).includes(version)) return fail(-32022, "unsupported MCP protocol version", { supported: [...MCP_PROTOCOLS], requested: version });
  if (!modern) return { modern: false };
  if (rpc.jsonrpc !== "2.0" || typeof version !== "string" || !object(meta?.[CAPABILITIES])) return fail(-32602, "modern requests require protocolVersion and clientCapabilities in params._meta");
  if (version !== header) return fail(-32020, "MCP protocol version header does not match the request body", { mismatch: "protocol_version", header: header ?? null, body: version });
  if (methodHeader !== rpc.method) return fail(-32020, "Mcp-Method header does not match the request body", { mismatch: "method", header: methodHeader ?? null, body: rpc.method });
  const name = rpc.method === "resources/read" ? rpc.params?.uri : ["tools/call", "prompts/get"].includes(rpc.method) ? rpc.params?.name : undefined;
  if (["tools/call", "resources/read", "prompts/get"].includes(rpc.method) && (typeof name !== "string" || decodedName !== name))
    return fail(-32020, "Mcp-Name header does not match the request body", { mismatch: "name", header: decodedName ?? null, body: typeof name === "string" ? name : null });
  return { modern: true };
}
const CACHEABLE_METHODS = new Set([
  "server/discover",
  "tools/list",
  "prompts/list",
  "resources/list",
  "resources/read",
  "resources/templates/list",
]);
export function isCacheableMcpMethod(method?: string): boolean {
  return Boolean(method && CACHEABLE_METHODS.has(method));
}

export function modernMcpResult(value: Record<string, unknown>, serverVersion: string, method?: string) {
  if (!object(value.result)) return value;
  const result = value.result;
  const cacheable = isCacheableMcpMethod(method);
  return {
    ...value,
    result: {
      ...result,
      resultType: "complete",
      ...(cacheable && typeof result.ttlMs !== "number" ? { ttlMs: 60_000 } : {}),
      ...(cacheable && result.cacheScope !== "public" && result.cacheScope !== "private" ? { cacheScope: "private" } : {}),
      _meta: {
        ...(object(result._meta) ? result._meta : {}),
        "io.modelcontextprotocol/serverInfo": { name: "mso", version: serverVersion },
      },
    },
  };
}
