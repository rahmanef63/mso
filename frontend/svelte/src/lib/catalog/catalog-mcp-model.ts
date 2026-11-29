// MCP extension installer: reviewed-plugin catalogue, install-form validation and
// snapshot parsing. Transport lives in `catalog-mcp-api.ts`.
// Reviewed plugins mirror `BUILT_IN_PLUGINS` in `lib/plugins/manifest.ts`. The
// browser may not import that server module, so ids, names and transports are
// restated; the install request names only the plugin id and the host resolves
// the endpoint from its own reviewed copy.

export type McpPluginId = "si-coder" | "batonly";
export type McpInstallScope = "host" | "project";
export type McpServerRow = {
  name: string; transport: "stdio" | "http"; auth: "none" | "configured" | "oauth" | "integration";
  plugin?: McpPluginId;
};
export type McpSnapshot = {
  project: string; installationScope: McpInstallScope; revision: string; servers: McpServerRow[];
};
export type McpMutationInput = {
  server: string; plugin?: McpPluginId; url?: string; user?: string; connection?: string;
};
export type McpMutationResult = {
  project: string; installationScope: McpInstallScope; action: "upsert" | "delete";
  server: string; revision: string; next?: string;
};
export type McpState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "ready"; snapshot: McpSnapshot; busy: boolean; notice: string | null; error: string | null }
  | { kind: "error"; message: string; forbidden?: boolean };

export const BUILTIN_MCP: ReadonlyArray<{
  id: McpPluginId; name: string; description: string; transport: "stdio" | "http";
  requiresConnection: boolean;
}> = [
  {
    id: "si-coder", name: "SI-Coder", transport: "stdio", requiresConnection: false,
    description: "Portable Agent Skills and MCP tools for building and publishing web applications.",
  },
  {
    id: "batonly", name: "Batonly", transport: "http", requiresConnection: true,
    description: "Delivery collaboration MCP bound to one exact MSO credential connection.",
  },
];

const SERVER_ALIAS = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const RESERVED = new Set(["__proto__", "constructor", "prototype"]);
const CREDENTIAL_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;

const ERROR_TEXT: Record<string, string> = {
  owner_required: "Owner role is required to install MCP servers.",
  "exact project required": "Choose this MSO host or one exact project name.",
  "invalid MCP server alias": "Aliases use letters, digits, dots, dashes or underscores (1 to 64 chars).",
  "MCP revision changed; inspect before editing": "The manifest changed. Refresh before installing.",
  "unsupported project plugin": "That plugin is not in the reviewed catalogue.",
  "project MCP limit is 16 servers": "This target already holds 16 MCP servers. Remove one first.",
};

export function mcpMessage(status: number, raw?: string): string {
  const known = raw ? ERROR_TEXT[raw] : undefined;
  if (known) return known;
  if (status === 401) return "Your session is unavailable. Sign in and retry.";
  if (status === 403) return "Owner role is required to install MCP servers.";
  if (status === 429) return "Too many requests. Wait a moment and retry.";
  if (status === 400 && raw) return raw.slice(0, 200);
  if (status === 502 || status === 503) return "The MCP registry is temporarily unavailable. Retry when ready.";
  return `MCP request failed (${status}).`;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isNonEmpty = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

export function isValidServerAlias(value: string): boolean {
  return SERVER_ALIAS.test(value) && !RESERVED.has(value);
}

/** Validates the exact upsert payload `project_mcp_manage` accepts so the form can
 *  refuse a half-filled request instead of learning it from a 400. */
export function validateMcpInstall(input: McpMutationInput): string | null {
  if (!isValidServerAlias(input.server)) return "Choose an alias using letters, digits, dots, dashes or underscores.";
  const hasUser = Boolean(input.user), hasConnection = Boolean(input.connection);
  if (hasUser !== hasConnection) return "Supply both the credential user and the connection name, or neither.";
  if (hasUser && (!CREDENTIAL_ID.test(input.user!) || !CREDENTIAL_ID.test(input.connection!))) {
    return "Credential user and connection use lowercase letters, digits, dashes or underscores.";
  }
  if (input.plugin && input.url?.trim()) return "A reviewed plugin resolves its own endpoint. Do not send a URL with it.";
  if (input.plugin === "batonly" && !hasUser) return "Batonly requires an exact credential user and connection.";
  if (!input.plugin) {
    const url = (input.url ?? "").trim();
    if (!url) return "Enter an HTTPS endpoint, or choose a reviewed plugin.";
    let parsed: URL;
    try { parsed = new URL(url); } catch { return "Enter a valid HTTPS endpoint."; }
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash) {
      return "Endpoint must be HTTPS without credentials, query parameters, or fragments.";
    }
  }
  return null;
}

/** The server also compares the endpoint against the bound private connection;
 *  this early check keeps that failure in the form instead of after a write. */
export function endpointMatchesConnection(rawUrl: string | undefined, connectionEndpoint: string | null): boolean {
  if (!rawUrl?.trim() || !connectionEndpoint) return true;
  const normal = (value: string): string | null => {
    try { const url = new URL(value); return `${url.origin}${url.pathname.replace(/\/+$/, "")}`; } catch { return null; }
  };
  const left = normal(rawUrl.trim()), right = normal(connectionEndpoint);
  return left !== null && left === right;
}

function parseServer(value: unknown): McpServerRow | null {
  if (!isRecord(value) || !isNonEmpty(value.name)) return null;
  const transport = value.transport === "http" ? "http" : value.transport === "stdio" ? "stdio" : null;
  if (!transport) return null;
  const auth = value.auth === "configured" || value.auth === "oauth" || value.auth === "integration" ? value.auth : "none";
  const plugin = value.plugin === "si-coder" || value.plugin === "batonly" ? value.plugin : undefined;
  return { name: value.name, transport, auth, ...(plugin ? { plugin } : {}) };
}

export function parseMcpSnapshot(value: unknown): McpSnapshot | null {
  if (!isRecord(value) || !isNonEmpty(value.project) || !isNonEmpty(value.revision) || !Array.isArray(value.servers)) return null;
  const servers: McpServerRow[] = [];
  for (const row of value.servers) {
    const server = parseServer(row);
    if (!server) return null;
    servers.push(server);
  }
  return {
    project: value.project, installationScope: value.installationScope === "host" ? "host" : "project",
    revision: value.revision, servers,
  };
}

export function parseMcpMutation(value: unknown): McpMutationResult | null {
  if (!isRecord(value) || !isNonEmpty(value.project) || !isNonEmpty(value.server)
      || !isNonEmpty(value.revision) || (value.action !== "upsert" && value.action !== "delete")) return null;
  return {
    project: value.project, installationScope: value.installationScope === "host" ? "host" : "project",
    action: value.action, server: value.server, revision: value.revision,
    ...(typeof value.next === "string" ? { next: value.next } : {}),
  };
}

export function matchesMcpServer(server: McpServerRow, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return `${server.name} ${server.transport} ${server.auth} ${server.plugin ?? ""}`.toLowerCase().includes(q);
}
