import { ApiError } from "../host-api.ts";
import { detectShellBridge, resolveApiUrl, type ShellBridge } from "../shell-bridge.ts";

const endpoint = "/api/v1/agent-sessions?view=resources";
const isRecord = (row: unknown): row is Record<string, unknown> => !!row && typeof row === "object" && !Array.isArray(row);
export type ResourceKind = "report" | "screenshot";
export type Resource = {
  id: string; filename: string; kind: ResourceKind; project: string; feature: string; createdAt: string;
  bytes: number; sessionId: string; sessionName: string; sessionTitle: string; source: string;
};

function pathFor(resource: Resource, preview: boolean) {
  const params = new URLSearchParams({ session: resource.sessionId, artifact: resource.id });
  if (preview) params.set("mode", "preview");
  return `${endpoint}&${params}`;
}

export function resourceUrl(resource: Resource, preview: boolean, bridge = detectShellBridge()) {
  return resolveApiUrl(pathFor(resource, preview), bridge);
}

async function request(path: string, signal: AbortSignal, bridge: ShellBridge, fetcher: typeof fetch) {
  const reply = await fetcher(resolveApiUrl(path, bridge), {
    headers: { Accept: "application/json" }, cache: "no-store",
    credentials: bridge.apiBaseOrigin ? "include" : "same-origin",
    signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
  });
  if (reply.status === 401 || reply.status === 403) throw new ApiError("Explorer requires an Owner session.", reply.status);
  if (reply.status === 404) throw new ApiError("This resource has expired or is unavailable.", 404);
  if (!reply.ok || !reply.headers.get("content-type")?.includes("application/json"))
    throw new ApiError("Explorer is unavailable. Refresh and try again.", reply.status || 502);
  return reply.json() as Promise<unknown>;
}

function parseResource(row: unknown): Resource {
  if (!isRecord(row)) throw new ApiError("Invalid resource metadata.", 502);
  const { id, filename, kind, project, feature, createdAt, bytes, sessionId, sessionName, sessionTitle, source } = row;
  if (typeof id !== "string" || typeof filename !== "string" || (kind !== "report" && kind !== "screenshot") ||
      typeof project !== "string" || typeof feature !== "string" || typeof createdAt !== "string" || typeof bytes !== "number" ||
      typeof sessionId !== "string" || typeof sessionName !== "string" || typeof sessionTitle !== "string" || typeof source !== "string")
    throw new ApiError("Invalid resource metadata.", 502);
  return { id, filename, kind, project, feature, createdAt, bytes, sessionId, sessionName, sessionTitle, source };
}

export async function readResources(
  filters: { q: string; kind: "" | ResourceKind; before?: string }, signal: AbortSignal,
  bridge = detectShellBridge(), fetcher = fetch,
) {
  const params = new URLSearchParams({ q: filters.q, kind: filters.kind });
  if (filters.before) params.set("before", filters.before);
  const data = await request(`${endpoint}&${params}`, signal, bridge, fetcher);
  if (!isRecord(data) || !Array.isArray(data.resources) || typeof data.unavailableSources !== "number")
    throw new ApiError("Invalid Explorer response.", 502);
  return {
    resources: data.resources.map(parseResource),
    unavailableSources: data.unavailableSources,
    nextBefore: typeof data.nextBefore === "string" ? data.nextBefore : undefined,
  };
}

export async function readReportPreview(resource: Resource, signal: AbortSignal) {
  const data = await request(pathFor(resource, true), signal, detectShellBridge(), fetch);
  if (!isRecord(data) || typeof data.text !== "string" || typeof data.truncated !== "boolean")
    throw new ApiError("Invalid report preview.", 502);
  return { text: data.text, truncated: data.truncated };
}
