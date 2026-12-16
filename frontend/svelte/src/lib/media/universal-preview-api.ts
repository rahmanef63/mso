import { ApiError } from "../host-api.ts";
import { detectShellBridge, resolveApiUrl, type ShellBridge } from "../shell-bridge.ts";

export { ApiError };
export type { ShellBridge };

export type PreviewRenderKind =
  | "image" | "svg" | "pdf-pages" | "table" | "slides" | "audio" | "video" | "cad" | "3d" | "text" | "unavailable";
export type ExecutionEngine = "pure-code" | "artcraft";
export type ArtCraftJobStatus = "queued" | "running" | "completed" | "failed" | "cancelled" | "blocked";

export type ArtCraftArtifactRef = {
  fileName: string; mimeType: string; sizeBytes: number; sha256: string;
  width?: number; height?: number; pageCount?: number; kind: PreviewRenderKind; artifactUrl?: string;
};

export type ArtCraftRevisionRecord = {
  revisionId: string; createdAt: string; tenantId: string; projectId: string;
  sourcePath: string; sourceSha256: string; outputPath: string; outputSha256: string;
  engine: ExecutionEngine; appId: string | null; toolVersion: string; action: string;
  jobId: string; sizeBytes: number; summary: string;
};

export type ArtCraftJobMemoryTelemetry = {
  beforeMiB: number; peakMiB: number; afterMiB: number; limitMiB: number;
  mechanism: "systemd-cgroup-v2" | "none"; durationMs: number;
  childCountPeak: number; reapedCleanly: boolean; oomKilled?: boolean;
};

export type ArtCraftJobRecord = {
  id: string; idempotencyKey?: string; status: ArtCraftJobStatus; engine: ExecutionEngine;
  appId: string | null; toolVersion: string; action: string; tenantId: string; projectId: string; actor: string;
  inputPath?: string; outputPath?: string; revisionId?: string; progress: number; progressMessage: string;
  reason: string; createdAt: string; startedAt?: string; finishedAt?: string; exitCode?: number | null;
  pid?: number | null; errorCode?: string; errorMessage?: string;
  memory?: ArtCraftJobMemoryTelemetry; artifacts?: ArtCraftArtifactRef[]; result?: Record<string, unknown>;
};

export type UniversalPreviewTable = {
  columns: string[]; rows: string[][]; totalRows: number; truncated: boolean;
};

export type UniversalPreviewPayload = {
  cacheKey: string; cached: boolean; tenantId: string; projectId: string;
  sourcePath: string; sourceName: string; sourceSha256: string; sourceSizeBytes: number;
  kind: PreviewRenderKind; engine: ExecutionEngine; appId: string | null; toolVersion: string;
  status: "ready" | "queued" | "running" | "error" | "unavailable";
  jobId?: string; progress?: number; reason: string; error?: string;
  artifacts: ArtCraftArtifactRef[]; table?: UniversalPreviewTable; textPreview?: string;
  sanitizedSvg?: string; revisions: ArtCraftRevisionRecord[]; createdAt: string;
};

export type FetchUniversalPreviewOptions = {
  path: string; projectId?: string; tenantId?: string; generate?: boolean; revision?: string;
  signal?: AbortSignal; fetcher?: typeof fetch; bridge?: ShellBridge;
};

export type ArtCraftRequestOptions = {
  signal?: AbortSignal; fetcher?: typeof fetch; bridge?: ShellBridge;
};

export type CancelArtCraftJobResult = { cancelled: boolean; job: ArtCraftJobRecord | null };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function statusMessage(status: number, resource: string): string {
  if (status === 400) return `The ${resource} request was invalid.`;
  if (status === 401 || status === 403) return "Your session is unavailable or this device no longer has access.";
  if (status === 404) return `The requested ${resource} resource was not found.`;
  if (status === 429) return "Too many ArtCraft requests. Wait a moment and retry.";
  if (status >= 500) return `The ArtCraft ${resource} service is unavailable (${status}). Retry when ready.`;
  return `ArtCraft ${resource} request failed (${status}).`;
}

async function requestJson(
  method: "GET" | "DELETE", apiPath: string, opts: ArtCraftRequestOptions, resource: string,
): Promise<unknown> {
  const bridge = opts.bridge ?? detectShellBridge();
  const fetcher = opts.fetcher ?? fetch;
  const timeout = AbortSignal.timeout(20_000);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  const response = await fetcher(resolveApiUrl(apiPath, bridge), {
    method,
    credentials: bridge.apiBaseOrigin ? "include" : "same-origin",
    cache: "no-store",
    signal,
    headers: { Accept: "application/json" },
  });
  const isJson = response.headers.get("content-type")?.includes("application/json") ?? false;
  if (!isJson) {
    if (!response.ok) throw new ApiError(statusMessage(response.status, resource), response.status);
    if (response.status === 204) return null;
    throw new ApiError("MSO API is unavailable. Configure the local backend before retrying.", 502);
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    if (!response.ok) throw new ApiError(statusMessage(response.status, resource), response.status);
    throw new ApiError(`The ArtCraft ${resource} response is invalid.`, 502);
  }
  if (!response.ok) throw new ApiError(statusMessage(response.status, resource), response.status);
  return body;
}

function assertPreviewPayload(value: unknown): UniversalPreviewPayload {
  if (!isRecord(value) || typeof value.kind !== "string" || typeof value.status !== "string"
      || !Array.isArray(value.artifacts) || !Array.isArray(value.revisions)) {
    throw new ApiError("The ArtCraft preview response is invalid.", 502);
  }
  return value as unknown as UniversalPreviewPayload;
}

function assertJobRecord(value: unknown): ArtCraftJobRecord {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.status !== "string") {
    throw new ApiError("The ArtCraft job response is invalid.", 502);
  }
  return value as unknown as ArtCraftJobRecord;
}

function encodeJobId(jobId: string): string {
  const trimmed = jobId.trim();
  if (!trimmed) throw new ApiError("A job id is required.", 400);
  return encodeURIComponent(trimmed);
}

export async function fetchUniversalPreview(opts: FetchUniversalPreviewOptions): Promise<UniversalPreviewPayload> {
  const trimmed = opts.path.trim();
  if (!trimmed) throw new ApiError("A file path is required for preview.", 400);
  const query = new URLSearchParams();
  query.set("path", trimmed);
  if (opts.projectId?.trim()) query.set("projectId", opts.projectId.trim());
  if (opts.tenantId?.trim()) query.set("tenantId", opts.tenantId.trim());
  if (opts.generate) query.set("generate", "1");
  if (opts.revision?.trim()) query.set("revision", opts.revision.trim());
  const body = await requestJson("GET", `/api/v1/artcraft/preview?${query.toString()}`, opts, "preview");
  return assertPreviewPayload(body);
}

export async function fetchArtCraftJob(jobId: string, opts: ArtCraftRequestOptions = {}): Promise<ArtCraftJobRecord> {
  const id = encodeJobId(jobId);
  return assertJobRecord(await requestJson("GET", `/api/v1/artcraft/jobs/${id}`, opts, "job"));
}

export async function cancelArtCraftJob(
  jobId: string, opts: ArtCraftRequestOptions = {},
): Promise<CancelArtCraftJobResult> {
  const id = encodeJobId(jobId);
  const body = await requestJson("DELETE", `/api/v1/artcraft/jobs/${id}`, opts, "job cancellation");
  if (body === null) return { cancelled: true, job: null };
  if (!isRecord(body)) throw new ApiError("The ArtCraft job cancellation response is invalid.", 502);
  const job = isRecord(body.job) ? assertJobRecord(body.job) : null;
  return { cancelled: body.cancelled === true, job };
}

export function buildPreviewArtifactUrl(
  params: { tenantId: string; projectId: string; key: string; file: string },
  bridge: ShellBridge = detectShellBridge(),
): string {
  const tenantId = params.tenantId.trim();
  const projectId = params.projectId.trim();
  const key = params.key.trim();
  const file = params.file.trim();
  if (!tenantId || !projectId || !key || !file) throw new Error("Artifact tenant, project, key and file are required.");
  const query = new URLSearchParams({ tenantId, projectId, key, file });
  return resolveApiUrl(`/api/v1/artcraft/preview/artifact?${query.toString()}`, bridge);
}

export function buildAgentRevisionPrompt(payload: {
  sourcePath: string; appId: string | null; revisionId?: string; instruction?: string;
}): string {
  const lines = [
    "Revise this artifact in MSO.",
    `Source path: ${payload.sourcePath.trim()}`,
    `ArtCraft app: ${payload.appId ?? "Pure code (no ArtCraft app)"}`,
  ];
  if (payload.revisionId?.trim()) lines.push(`Current revision: ${payload.revisionId.trim()}`);
  const instruction = payload.instruction?.trim();
  if (instruction) lines.push(`Requested change: ${instruction}`);
  lines.push("Keep the original file format and report the new revision id when finished.");
  return lines.join("\n");
}
