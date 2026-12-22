// MCP extension installer transport for the Extensions surface.
// Route verified: POST /api/v1/project-mcp (app/api/v1/project-mcp/route.ts) ->
// `handleProjectMcp`, which runs the `project_mcp_manage` capability with
// action=inspect|upsert|delete on `project=@host` or one exact project.
// There is no separate install route under app/api/mcp: that tree only serves
// tokens and activity, so nothing here guesses one.
import { ApiError } from "../host-api.ts";
import { detectShellBridge, resolveApiUrl, type ShellBridge } from "../shell-bridge.ts";
import {
  mcpMessage, parseMcpMutation, parseMcpSnapshot, validateMcpInstall,
  type McpMutationInput, type McpMutationResult, type McpSnapshot, type McpState,
} from "./catalog-mcp-model.ts";

export {
  BUILTIN_MCP, mcpMessage, isValidServerAlias, validateMcpInstall, matchesMcpServer,
  parseMcpMutation, parseMcpSnapshot,
} from "./catalog-mcp-model.ts";
export { ApiError };
export type {
  McpInstallScope, McpMutationInput, McpMutationResult, McpPluginId, McpServerRow, McpSnapshot, McpState,
} from "./catalog-mcp-model.ts";
export type { ShellBridge };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

type Call = { payload: Record<string, unknown>; timeout?: number };

async function call(
  { payload, timeout = 20_000 }: Call, signal: AbortSignal, fetcher: typeof fetch, bridge: ShellBridge,
): Promise<unknown> {
  const response = await fetcher(resolveApiUrl("/api/v1/project-mcp", bridge), {
    method: "POST", credentials: bridge.apiBaseOrigin ? "include" : "same-origin", cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const isJson = response.headers.get("content-type")?.includes("application/json") ?? false;
  if (!isJson) {
    if (!response.ok) throw new ApiError(mcpMessage(response.status), response.status);
    throw new ApiError("MSO API is unavailable. Configure the local backend before retrying.", 502);
  }
  let data: unknown;
  try { data = await response.json(); } catch {
    throw new ApiError("The MSO MCP response is invalid.", 502);
  }
  if (!response.ok) {
    const error = isRecord(data) && typeof data.error === "string" ? data.error : undefined;
    throw new ApiError(mcpMessage(response.status, error), response.status);
  }
  return data;
}

export async function readMcpInstallations(
  project: string, signal: AbortSignal, fetcher = fetch, bridge: ShellBridge = detectShellBridge(),
): Promise<McpSnapshot> {
  const data = await call({ payload: { project, action: "inspect" }, timeout: 30_000 }, signal, fetcher, bridge);
  const snapshot = parseMcpSnapshot(data);
  if (!snapshot) throw new ApiError("The MSO MCP response is invalid.", 502);
  return snapshot;
}

export async function mutateMcpInstallation(
  project: string, action: "upsert" | "delete", revision: string, input: McpMutationInput,
  signal: AbortSignal, fetcher = fetch, bridge: ShellBridge = detectShellBridge(),
): Promise<McpMutationResult> {
  if (action === "upsert") {
    const problem = validateMcpInstall(input);
    if (problem) throw new ApiError(problem, 400);
  } else if (!input.server || !revision) {
    throw new ApiError("Choose an installed server to remove.", 400);
  }
  const data = await call({
    payload: {
      project, action, revision, server: input.server,
      ...(action === "upsert" && input.plugin ? { plugin: input.plugin } : {}),
      ...(action === "upsert" && !input.plugin && input.url ? { url: input.url.trim() } : {}),
      ...(action === "upsert" && input.user && input.connection ? { user: input.user, connection: input.connection } : {}),
    },
  }, signal, fetcher, bridge);
  const result = parseMcpMutation(data);
  if (!result) throw new ApiError("The MSO MCP response is invalid.", 502);
  return result;
}

/** One controller owns inspect and mutations so a write can never race a reload:
 *  every run bumps a generation and only the newest answer is committed. */
export function createMcpController(
  update: (state: McpState) => void, fetcher = fetch, bridge?: ShellBridge,
) {
  let generation = 0; let active: AbortController | undefined; let disposed = false;
  let project = "@host"; let current: McpSnapshot | null = null;

  async function run(target: string, mutate: ((signal: AbortSignal, revision: string) => Promise<McpMutationResult>) | null) {
    if (disposed) return;
    const runId = ++generation;
    active?.abort();
    const ctrl = (active = new AbortController());
    if (mutate && current) update({ kind: "ready", snapshot: current, busy: true, notice: null, error: null });
    else update({ kind: "loading" });
    let notice: string | null = null;
    try {
      if (mutate) {
        const result = await mutate(ctrl.signal, current?.revision ?? "");
        if (disposed || runId !== generation) return;
        notice = result.action === "delete" ? `Removed ${result.server}.` : `Installed ${result.server}.`;
      }
      const snapshot = await readMcpInstallations(target, ctrl.signal, fetcher, bridge);
      if (disposed || runId !== generation) return;
      project = target; current = snapshot;
      update({ kind: "ready", snapshot, busy: false, notice, error: null });
    } catch (error) {
      if (disposed || runId !== generation || ctrl.signal.aborted) return;
      const message = error instanceof ApiError ? error.message : "Could not read MCP installations.";
      const forbidden = error instanceof ApiError && error.status === 403;
      if (!mutate || !current) { update({ kind: "error", message, ...(forbidden ? { forbidden: true } : {}) }); return; }
      update({ kind: "ready", snapshot: current, busy: false, notice: null, error: message });
    }
  }

  return {
    async refresh(target = project) { await run(target, null); },
    /** Switching target drops the snapshot so a stale revision is never reused. */
    async setTarget(target: string) {
      // The panel already names the new target, so a failed read must not leave writes aimed at the old one.
      if (target !== project) { project = target; current = null; }
      await run(target, null);
    },
    async install(input: McpMutationInput) {
      await run(project, (signal, revision) => mutateMcpInstallation(project, "upsert", revision, input, signal, fetcher, bridge));
    },
    async remove(server: string) {
      await run(project, (signal, revision) => mutateMcpInstallation(project, "delete", revision, { server }, signal, fetcher, bridge));
    },
    get target() { return project; },
    get snapshot() { return current; },
    dispose() { disposed = true; generation++; active?.abort(); },
  };
}
