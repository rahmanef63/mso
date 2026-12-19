import { createHash } from "node:crypto";
import type { ProjectMcpTool } from "@/lib/contracts/project-mcp";
import type { ProjectMcpServer } from "./project-mcp-config";

export const MCP_CACHE_MS = 30_000;
export const MODERN = "2026-07-28", LEGACY = "2025-11-25";

export function connectionIdentity(server: ProjectMcpServer, allowed: string[] | null) {
  return createHash("sha256").update(JSON.stringify([MODERN, LEGACY, server, allowed])).digest("hex");
}

type Page = { tools: ProjectMcpTool[]; next?: string; hash: string; sessionUntil?: number };
type Entry = { until: number; page: Promise<Page> };
const pages = new Map<string, Entry>();

export function expireCatalog(identity: string) {
  for (const key of pages.keys()) if (key.startsWith(identity + ":")) pages.delete(key);
}

// Install the promise before yielding. A refresh removes earlier requests too,
// so neither a late success nor a late failure can replace the newer page.
export async function readCatalogPage(identity: string, remote: string | undefined, refresh: boolean, load: () => Promise<Page>) {
  const key = identity + ":" + (remote ?? ""), now = Date.now();
  if (refresh) expireCatalog(identity);
  for (const [k, entry] of pages) if (entry.until <= now) pages.delete(k);
  const previous = pages.get(key);
  const entry = previous ?? { page: load(), until: now + MCP_CACHE_MS };
  if (!previous) {
    if (pages.size >= 16) pages.delete(pages.keys().next().value!);
    pages.set(key, entry);
  }
  try {
    const page = await entry.page;
    if (page.sessionUntil !== undefined) entry.until = Math.min(entry.until, page.sessionUntil);
    if (pages.get(key) !== entry) throw new Error("project MCP catalog changed; restart discovery");
    return { page, cached: Boolean(previous), until: entry.until };
  } catch (error) {
    if (pages.get(key) === entry) pages.delete(key);
    throw error;
  }
}
