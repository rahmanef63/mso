import { ApiError } from "../host-api.ts";
export { ApiError };
import { detectShellBridge } from "../shell-bridge.ts";
import type { ShellBridge } from "../shell-bridge.ts";
import { isRecord, requestJson } from "./settings-request.ts";

// ---------------------------------------------------------------------------
// Project MCP bindings
// ---------------------------------------------------------------------------
// `POST /api/v1/project-mcp` is a thin RPC in front of the `project_mcp_manage`
// capability: `inspect` reads the installation and its revision, while
// `upsert` and `delete` modify it. `project` is an exact project id/path/name or `@host`
// for the MSO host scope. Mutations require the `revision` returned by inspect,
// so a stale panel can never clobber a concurrent edit.

export type ProjectMcpTransport = "stdio" | "sse" | "http";
export type ProjectMcpAuth = "none" | "configured" | "oauth" | "integration";
export type ProjectMcpPluginId = "si-coder" | "batonly";

export type ProjectMcpServerRow = {
  name: string;
  transport: string;
  auth: ProjectMcpAuth;
  plugin?: ProjectMcpPluginId;
  credentialAuthority?: "mso";
};

export type ProjectMcpInspect = {
  project: string;
  installationScope: "host" | "project";
  revision: string;
  servers: ProjectMcpServerRow[];
};

export const PROJECT_MCP_HOST = "@host";

const SERVER_ALIAS = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const RESERVED_ALIASES = new Set(["__proto__", "constructor", "prototype"]);
/** Mirror of the server-side project MCP limit. */
export const PROJECT_MCP_MAX_SERVERS = 16;

export function isValidProjectMcpAlias(alias: string): boolean {
  return SERVER_ALIAS.test(alias) && !RESERVED_ALIASES.has(alias);
}

/** HTTPS endpoint without credentials, query, or fragment. Empty means "not an
 *  HTTP server", which is valid only when a reviewed plugin is selected. */
export function normalizeProjectMcpUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  let url: URL;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  if (url.search || url.hash) return null;
  if (!url.hostname) return null;
  return url.toString();
}

function parseServers(raw: unknown): ProjectMcpServerRow[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((row): ProjectMcpServerRow[] => {
    if (!isRecord(row) || typeof row.name !== "string" || !row.name) return [];
    const auth = row.auth === "configured" || row.auth === "oauth" || row.auth === "integration" ? row.auth : "none";
    const plugin = row.plugin === "si-coder" || row.plugin === "batonly" ? row.plugin : undefined;
    return [{
      name: row.name,
      transport: typeof row.transport === "string" ? row.transport : "stdio",
      auth,
      ...(plugin ? { plugin } : {}),
      ...(row.credentialAuthority === "mso" ? { credentialAuthority: "mso" as const } : {}),
    }];
  });
}

export function parseProjectMcpInspect(raw: unknown): ProjectMcpInspect {
  if (!isRecord(raw)) throw new ApiError("The project MCP response is invalid.", 502);
  if (typeof raw.revision !== "string" || !raw.revision) {
    throw new ApiError("The project MCP response is invalid.", 502);
  }
  return {
    project: typeof raw.project === "string" ? raw.project : "",
    installationScope: raw.installationScope === "host" ? "host" : "project",
    revision: raw.revision,
    servers: parseServers(raw.servers),
  };
}

export async function inspectProjectMcp(
  project: string,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  bridge: ShellBridge = detectShellBridge(),
): Promise<ProjectMcpInspect> {
  const target = project.trim();
  if (!target) throw new ApiError("Select a project or the host scope first.", 400);
  const raw = await requestJson("/api/v1/project-mcp", {
    method: "POST",
    body: { action: "inspect", project: target },
    label: "project MCP",
    signal,
    fetcher,
    bridge,
  });
  return parseProjectMcpInspect(raw);
}

export type ProjectMcpMutation =
  | { action: "upsert"; server: string; url: string; user?: string; connection?: string }
  | { action: "upsert"; server: string; plugin: ProjectMcpPluginId; user?: string; connection?: string }
  | { action: "delete"; server: string };

export type ProjectMcpApplyInput = {
  project: string;
  revision: string;
  mutation: ProjectMcpMutation;
};

export async function applyProjectMcp(
  input: ProjectMcpApplyInput,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  bridge: ShellBridge = detectShellBridge(),
): Promise<ProjectMcpInspect> {
  const project = input.project.trim();
  const revision = input.revision.trim();
  if (!project) throw new ApiError("Select a project or the host scope first.", 400);
  if (!revision) throw new ApiError("Inspect the project before changing its MCP servers.", 400);
  const alias = input.mutation.server.trim();
  if (!isValidProjectMcpAlias(alias)) {
    throw new ApiError("Server alias must be 1 to 64 letters, numbers, dots, dashes, or underscores.", 400);
  }
  const body: Record<string, unknown> = { project, revision, action: input.mutation.action, server: alias };
  if (input.mutation.action === "upsert") {
    if ("plugin" in input.mutation) {
      body.plugin = input.mutation.plugin;
      if (input.mutation.plugin === "batonly") {
        if (!input.mutation.user?.trim() || !input.mutation.connection?.trim()) {
          throw new ApiError("Batonly needs an exact credential user and connection.", 400);
        }
      }
    } else {
      const url = normalizeProjectMcpUrl(input.mutation.url);
      if (!url) throw new ApiError("Enter an https endpoint without credentials or a query string.", 400);
      body.url = url;
    }
    if (input.mutation.user?.trim()) body.user = input.mutation.user.trim();
    if (input.mutation.connection?.trim()) body.connection = input.mutation.connection.trim();
  }
  const raw = await requestJson("/api/v1/project-mcp", {
    method: "POST",
    body,
    label: "project MCP",
    signal,
    fetcher,
    bridge,
  });
  // A mutation receipt may contain a new revision without the server inventory.
  // Return an empty revision in that case so the panel re-inspects before another write.
  if (isRecord(raw) && typeof raw.revision === "string" && Array.isArray(raw.servers)) return parseProjectMcpInspect(raw);
  return { project, installationScope: project === PROJECT_MCP_HOST ? "host" : "project", revision: "", servers: [] };
}
