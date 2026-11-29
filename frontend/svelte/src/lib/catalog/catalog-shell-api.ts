// Owner write path for the App Store: connect, import, update and uninstall shell apps.
// Route verified: POST /api/v1/shell-apps -> lib/surfaces/shell-apps-service.ts ->
// `manageShellApp`, whose actions are exactly add | update | remove | import and
// whose payload requires schemaVersion 1, expectedRevision and confirm === true.
import { ApiError } from "../host-api.ts";
import { detectShellBridge, resolveApiUrl, type ShellBridge } from "../shell-bridge.ts";
import type { ConnectedAppManifest } from "./catalog-shell-model.ts";
import { parseConnectedAppManifest } from "./catalog-shell-model.ts";

export { ApiError };
export type {
  ShellBridge,
};

export type ShellAppMode = "embed" | "tab";
export type ShellAppDraft = { id: string; title: string; description: string; url: string; mode: ShellAppMode };
export type ShellAppMutationResult = { id: string; revision?: string };

const APP_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const CTRL_RE = /[\u0000-\u001f\u007f]/;

export const SHELL_ERRORS: Record<string, string> = {
  invalid_shell_request: "Check the app fields and try again.",
  invalid_shell_app: "Check the app ID, title, description, URL, and open mode.",
  invalid_app_url: "Enter a valid application address.",
  plain_app_url_required: "Use an HTTP or HTTPS URL without credentials, query parameters, or fragments.",
  invalid_app_manifest: "That manifest did not pass review. Check its fields and version.",
  app_id_exists: "That app ID is already registered. Choose another ID.",
  app_not_found_or_ambiguous: "That app is no longer registered. Refresh and retry.",
  app_owned_by_another_surface: "This entry belongs to another surface. Choose a different app ID.",
  app_cookie_scope_conflict: "This address shares the MSO login cookie scope. Use a separate host address.",
  surface_registry_changed_reload: "The app list changed. Refresh and review your changes before saving again.",
  surface_registry_capacity: "The app registry is full. Remove an unused app first.",
  surface_registry_managed_by_environment: "This app list is managed by deployment configuration.",
  owner_required: "Owner role is required to manage the App Store.",
  rate_limited: "Too many requests. Wait a moment and retry.",
  surface_registry_unavailable: "The app registry is temporarily unavailable. Retry when ready.",
};

export function mutationMessage(status: number, code?: string): string {
  if (code && SHELL_ERRORS[code]) return SHELL_ERRORS[code];
  if (status === 401) return "Your session is unavailable. Sign in and retry.";
  if (status === 403) return "Owner role is required to manage the App Store.";
  if (status === 409) return "The registry changed or conflicted. Refresh and retry.";
  if (status === 429) return "Too many requests. Wait a moment and retry.";
  if (status === 502 || status === 503) return "That MSO surface is temporarily unavailable. Retry when ready.";
  return `App Store request failed (${status}).`;
}

export function isValidAppId(id: string): boolean {
  return typeof id === "string" && APP_ID_RE.test(id);
}

export function isPlainAppUrl(raw: string): boolean {
  if (typeof raw !== "string" || !raw || raw.length > 2048 || /[\\\u0000-\u001f\u007f]/.test(raw)) return false;
  let parsed: URL;
  try { parsed = new URL(raw); } catch { return false; }
  return (parsed.protocol === "http:" || parsed.protocol === "https:")
    && !parsed.username && !parsed.password && !parsed.search && !parsed.hash;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

type Call = { path: string; payload?: Record<string, unknown>; timeout?: number };

/** Shared JSON call for every catalog owner surface: one place maps transport
 *  failure, a non-JSON body and a route-level error code to an operator sentence. */
export async function shellCall(
  { path, payload, timeout = 20_000 }: Call,
  signal: AbortSignal, fetcher: typeof fetch, bridge: ShellBridge,
): Promise<unknown> {
  const headers: Record<string, string> = { Accept: "application/json" };
  let body: string | undefined;
  if (payload !== undefined) { headers["Content-Type"] = "application/json"; body = JSON.stringify(payload); }
  const response = await fetcher(resolveApiUrl(path, bridge), {
    method: payload === undefined ? "GET" : "POST",
    credentials: bridge.apiBaseOrigin ? "include" : "same-origin", cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]), headers,
    ...(body !== undefined ? { body } : {}),
  });
  const isJson = response.headers.get("content-type")?.includes("application/json") ?? false;
  if (!isJson) {
    if (!response.ok) throw new ApiError(mutationMessage(response.status), response.status);
    throw new ApiError("MSO API is unavailable. Configure the local backend before retrying.", 502);
  }
  let data: unknown;
  try { data = await response.json(); } catch {
    throw new ApiError("The MSO App Store response is invalid.", 502);
  }
  if (!response.ok) {
    const code = isRecord(data) && typeof data.error === "string" ? data.error : undefined;
    throw new ApiError(mutationMessage(response.status, code), response.status);
  }
  return data;
}

/** Client-side validation runs before the write so a round trip never starts on an
 *  input the server would reject; the server still re-validates every field. */
export function validateShellAppDraft(draft: ShellAppDraft): string | null {
  const title = draft.title.trim();
  const description = draft.description.trim();
  if (!isValidAppId(draft.id)) return "App ID must use lowercase letters, digits, or hyphens (1 to 64 chars).";
  if (!title || title.length > 120 || CTRL_RE.test(title)) return "Enter a valid app title (1 to 120 chars).";
  if (description.length > 240 || CTRL_RE.test(description)) return "Description must be 240 characters or fewer.";
  if (!isPlainAppUrl(draft.url)) return SHELL_ERRORS.plain_app_url_required!;
  if (draft.mode !== "embed" && draft.mode !== "tab") return "Mode must be embed or tab.";
  return null;
}

function mutationResult(data: unknown, fallbackId: string): ShellAppMutationResult {
  return {
    id: isRecord(data) && typeof data.id === "string" ? data.id : fallbackId,
    ...(isRecord(data) && typeof data.revision === "string" ? { revision: data.revision } : {}),
  };
}

function trimmedApp(draft: ShellAppDraft) {
  return {
    id: draft.id, title: draft.title.trim(), description: draft.description.trim(),
    url: new URL(draft.url).href, mode: draft.mode,
  };
}

export async function connectShellApp(
  draft: ShellAppDraft, expectedRevision: string, signal: AbortSignal,
  fetcher = fetch, bridge: ShellBridge = detectShellBridge(),
): Promise<ShellAppMutationResult> {
  const problem = validateShellAppDraft(draft);
  if (problem) throw new ApiError(problem, 400);
  const app = trimmedApp(draft);
  const data = await shellCall({
    path: "/api/v1/shell-apps",
    payload: { schemaVersion: 1, action: "add", expectedRevision, confirm: true, app },
  }, signal, fetcher, bridge);
  return mutationResult(data, app.id);
}

export async function updateShellApp(
  draft: ShellAppDraft, expectedRevision: string, signal: AbortSignal,
  fetcher = fetch, bridge: ShellBridge = detectShellBridge(),
): Promise<ShellAppMutationResult> {
  const problem = validateShellAppDraft(draft);
  if (problem) throw new ApiError(problem, 400);
  const app = trimmedApp(draft);
  const data = await shellCall({
    path: "/api/v1/shell-apps",
    payload: { schemaVersion: 1, action: "update", expectedRevision, confirm: true, app },
  }, signal, fetcher, bridge);
  return mutationResult(data, app.id);
}

export async function importShellAppManifest(
  manifest: ConnectedAppManifest, binding: { id: string; url: string; mode: ShellAppMode },
  expectedRevision: string, signal: AbortSignal,
  fetcher = fetch, bridge: ShellBridge = detectShellBridge(),
): Promise<ShellAppMutationResult> {
  if (!isValidAppId(binding.id)) throw new ApiError("App ID must use lowercase letters, digits, or hyphens (1 to 64 chars).", 400);
  if (!isPlainAppUrl(binding.url)) throw new ApiError(SHELL_ERRORS.plain_app_url_required!, 400);
  if (binding.mode !== "embed" && binding.mode !== "tab") throw new ApiError("Mode must be embed or tab.", 400);
  const data = await shellCall({
    path: "/api/v1/shell-apps",
    payload: {
      schemaVersion: 1, action: "import", expectedRevision, confirm: true, manifest,
      binding: { id: binding.id, url: new URL(binding.url).href, mode: binding.mode },
    },
  }, signal, fetcher, bridge);
  return mutationResult(data, binding.id);
}

export async function uninstallShellApp(
  id: string, expectedRevision: string, signal: AbortSignal,
  fetcher = fetch, bridge: ShellBridge = detectShellBridge(),
): Promise<ShellAppMutationResult> {
  if (!isValidAppId(id)) throw new ApiError("App ID is invalid.", 400);
  const data = await shellCall({
    path: "/api/v1/shell-apps",
    payload: { schemaVersion: 1, action: "remove", expectedRevision, confirm: true, id },
  }, signal, fetcher, bridge);
  return mutationResult(data, id);
}

/** Slug used by the connect form when the operator types a title first. */
export function slugifyAppId(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
}
