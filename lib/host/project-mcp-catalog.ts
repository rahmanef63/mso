import { createHash } from "node:crypto";
import { connectionIdentity, readCatalogPage } from "./project-mcp-cache";
import { httpSessionExpiry } from "./project-mcp-http";
import { discoveryQuery, selectTools } from "./project-mcp-selection";
import { projectMcpAuthorization } from "./project-mcp-auth";
import { withProjectMcpServer } from "./project-mcp-transport";
import type { ProjectMcpServer } from "./project-mcp-config";
import type { Rpc } from "./project-mcp-wire";
import type { ProjectMcpTool } from "@/lib/contracts/project-mcp";
export type { ProjectMcpTool } from "@/lib/contracts/project-mcp";
const object = (v: unknown): v is Record<string, unknown> => Boolean(v && typeof v === "object" && !Array.isArray(v));
export function publicTools(result: unknown): ProjectMcpTool[] {
  if (!object(result) || !Array.isArray(result.tools)) throw new Error("project MCP tools/list returned no tools array");
  return result.tools.map(raw => {
    if (!object(raw) || typeof raw.name !== "string" || !/^[A-Za-z0-9_.-]{1,128}$/.test(raw.name) || !object(raw.inputSchema)) throw new Error("invalid project MCP tool descriptor");
    const kept = Object.fromEntries(["title", "description", "outputSchema", "annotations", "icons", "execution", "_meta"].filter(k => raw[k] !== undefined).map(k => [k, raw[k]]));
    return { name: raw.name, inputSchema: raw.inputSchema, ...kept };
  });
}
function nextCursor(result: unknown): string | undefined {
  const next = (result as { nextCursor?: unknown })?.nextCursor;
  if (next === undefined) return;
  if (typeof next !== "string" || !next || next.length > 4096) throw new Error("project MCP returned an invalid continuation cursor");
  return next;
}
export async function allTools(rpc: (method: string, params?: unknown) => Promise<Rpc>): Promise<ProjectMcpTool[]> {
  const tools: ProjectMcpTool[] = [], seen = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < 8; page++) {
    const result = (await rpc("tools/list", cursor ? { cursor } : {})).result;
    tools.push(...publicTools(result)); cursor = nextCursor(result);
    if (!cursor) return tools;
    if (seen.has(cursor)) throw new Error("project MCP returned a repeated continuation cursor");
    seen.add(cursor);
  }
  throw new Error("project MCP catalog exceeds 8 pages; use paginated project_mcp_tools");
}
export type DiscoveryOptions = { cursor?: string; limit?: number; refresh?: boolean; query?: string };
export async function listMcpToolPage(server: ProjectMcpServer, options: DiscoveryOptions = {}) {
  const query = discoveryQuery(options.query);
  const auth = await projectMcpAuthorization(server);
  // Match the transport's grant identity even when the same login renews its access token.
  const identity = connectionIdentity(auth.identity, auth.allowed);
  let remote: string | undefined, offset = 0, expectedHash: string | undefined;
  if (options.cursor) {
    if (options.cursor.length > 8192) throw new Error("invalid project MCP cursor");
    let c; try { c = JSON.parse(Buffer.from(options.cursor, "base64url").toString()); } catch { throw new Error("invalid project MCP cursor"); }
    if (!object(c) || c.identity !== identity || c.query !== query || !Number.isSafeInteger(c.offset) || Number(c.offset) < 0 ||
      (c.remote !== undefined && (typeof c.remote !== "string" || c.remote.length > 4096))) throw new Error("project MCP cursor expired or belongs to another connection");
    remote = c.remote as string | undefined; offset = Number(c.offset); expectedHash = typeof c.hash === "string" ? c.hash : undefined;
  }
  const load = async () => {
    const result = await withProjectMcpServer(server, async rpc =>
      (await rpc("tools/list", remote ? { cursor: remote } : {})).result,
      { identity, refresh: options.refresh });
    const tools = publicTools(result), next = nextCursor(result);
    if (next === remote && remote !== undefined) throw new Error("project MCP returned a repeated continuation cursor");
    return { tools, next, sessionUntil: httpSessionExpiry(identity), hash: createHash("sha256").update(JSON.stringify(tools)).digest("hex") };
  };
  const { page, cached, until } = server.transport === "http"
    ? await readCatalogPage(identity, remote, options.refresh === true, load)
    : { page: await load(), cached: false, until: 0 };
  if (server.integration) {
    const current = await projectMcpAuthorization(server);
    if (connectionIdentity(current.identity, current.allowed) !== identity) throw new Error("project MCP connection changed; restart discovery");
  }
  const search = query ? selectTools(page.tools, query, Boolean(remote || page.next)) : undefined;
  const matches = search?.matches ?? page.tools;
  if (expectedHash && page.hash !== expectedHash) throw new Error("project MCP page changed; restart discovery");
  const limit = Math.max(1, Math.min(100, Math.trunc(options.limit ?? 50)));
  if (offset > matches.length) throw new Error("project MCP page changed; restart discovery");
  const tools: ProjectMcpTool[] = []; let bytes = 0;
  for (const tool of matches.slice(offset, offset + limit)) {
    const size = Buffer.byteLength(JSON.stringify(tool));
    if (tools.length && bytes + size > 48 * 1024) break;
    tools.push(tool); bytes += size;
  }
  const more = offset + tools.length < matches.length;
  const next = more ? { identity, query, remote, offset: offset + tools.length, hash: page.hash } : page.next ? { identity, query, remote: page.next, offset: 0 } : undefined;
  return { tools: structuredClone(tools), ...(search ? { selection: search.selection } : {}), ...(next ? { nextCursor: Buffer.from(JSON.stringify(next)).toString("base64url") } : {}),
    complete: !next, cached, cacheTtlMs: Math.max(0, until - Date.now()) };
}
