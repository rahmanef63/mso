import { ApiError } from "../host-api.ts";
export { ApiError };
import { detectShellBridge, resolveApiUrl } from "../shell-bridge.ts";
import type { ShellBridge } from "../shell-bridge.ts";
import { isRecord } from "./settings-request.ts";

// ---------------------------------------------------------------------------
// Account avatar (upload / remove)
// ---------------------------------------------------------------------------
// `POST /api/auth/account/icon` takes the raw image bytes, not JSON, so it cannot
// use requestJson. The route caps the raw body at 8 MiB, but proxy.ts rejects any
// request body over 1 MiB before the route runs, so the client pre-shrinks and
// refuses anything the transport cannot carry.

/** Mirror of PROXY_BODY_LIMIT in scripts/server-body-policy.mjs. */
export const ICON_TRANSPORT_LIMIT_BYTES = 1024 * 1024;
/** Mirror of MAX_INPUT_BYTES in lib/auth/account-icon-image.ts. */
export const ICON_ROUTE_LIMIT_BYTES = 8 * 1024 * 1024;
export const ICON_PRESHRINK_MAX_EDGE = 1024;
export const ICON_ACCEPT = "image/png,image/jpeg,image/webp,image/gif,image/avif";

const UPLOAD_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"]);

const ICON_ERRORS: Record<string, string> = {
  too_large: "That image is too large to upload. Pick a smaller one.",
  too_many_pixels: "That image has too many pixels to convert safely.",
  unsupported_type: "Use a PNG, JPEG, WebP, GIF, or AVIF image.",
  invalid_image: "That image could not be decoded.",
  owner_required: "Only an Owner device can change the account avatar.",
  demo: "Account avatar changes are unavailable in demo mode.",
  cross_origin_blocked: "Upload blocked: this page and the MSO host do not share an origin.",
  unauthorized: "Your session is unavailable. Sign in again.",
};

export type AccountImageProfile = { icon: { type: "image"; src: string } } & Record<string, unknown>;

export function iconUploadError(code: string, status: number): string {
  return ICON_ERRORS[code] ?? `Avatar upload failed (${status}).`;
}

/** Why a picked file cannot be sent at all, or null when it is acceptable. */
export function iconFileProblem(file: { type: string; size: number }): string | null {
  if (!UPLOAD_TYPES.has(file.type)) return ICON_ERRORS.unsupported_type;
  if (file.size <= 0) return ICON_ERRORS.invalid_image;
  if (file.size > ICON_ROUTE_LIMIT_BYTES) return ICON_ERRORS.too_large;
  return null;
}

export function validateIconUpload(type: string, bytes: number): string | null {
  if (!Number.isFinite(bytes) || bytes <= 0) return ICON_ERRORS.invalid_image;
  if (bytes > ICON_TRANSPORT_LIMIT_BYTES) return ICON_ERRORS.too_large;
  return iconFileProblem({ type, size: bytes });
}

function parseImageProfile(raw: unknown): AccountImageProfile {
  if (!isRecord(raw)) throw new ApiError("The account profile response is invalid.", 502);
  const icon = isRecord(raw.icon) ? raw.icon : null;
  if (!icon || icon.type !== "image" || typeof icon.src !== "string" || !icon.src.startsWith("data:image/")) {
    throw new ApiError("The account profile response is invalid.", 502);
  }
  return raw as AccountImageProfile;
}

/** Uploads already-shrunk image bytes. `blob` must be one of UPLOAD_TYPES. */
export async function uploadAccountIcon(
  blob: Blob,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  bridge: ShellBridge = detectShellBridge(),
): Promise<AccountImageProfile> {
  const problem = validateIconUpload(blob.type, blob.size);
  if (problem) throw new ApiError(problem, 400);
  const res = await fetcher(resolveApiUrl("/api/auth/account/icon", bridge), {
    method: "POST",
    credentials: bridge.apiBaseOrigin ? "include" : "same-origin",
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
    headers: { Accept: "application/json", "Content-Type": blob.type },
    body: blob,
  });
  const isJson = res.headers.get("content-type")?.includes("application/json") ?? false;
  const parsed: unknown = isJson ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    const code = isRecord(parsed) && typeof parsed.error === "string" ? parsed.error : "";
    throw new ApiError(iconUploadError(code, res.status), res.status);
  }
  return parseImageProfile(parsed);
}

/** Reads the stored avatar. `/api/auth/account` is the single JSON source of the
 *  profile; the icon route only serves bytes for a caller that already knows an
 *  image is stored (it answers 404 otherwise, which would render as a broken img). */
export async function readAccountAvatar(
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  bridge: ShellBridge = detectShellBridge(),
): Promise<string | null> {
  const res = await fetcher(resolveApiUrl("/api/auth/account", bridge), {
    method: "GET",
    credentials: bridge.apiBaseOrigin ? "include" : "same-origin",
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    headers: { Accept: "application/json" },
  });
  if (!res.ok) return null;
  const raw: unknown = await res.json().catch(() => null);
  if (!isRecord(raw) || !isRecord(raw.icon)) return null;
  const icon = raw.icon;
  return icon.type === "image" && typeof icon.src === "string" && icon.src.startsWith("data:image/") ? icon.src : null;
}

/** Clears a custom avatar by writing the default preset icon back through the
 *  JSON route. The image route has no DELETE: it only ever replaces the icon. */
export async function removeAccountIcon(
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  bridge: ShellBridge = detectShellBridge(),
): Promise<void> {
  const res = await fetcher(resolveApiUrl("/api/auth/account", bridge), {
    method: "POST",
    credentials: bridge.apiBaseOrigin ? "include" : "same-origin",
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ icon: { type: "preset", id: "user" } }),
  });
  const isJson = res.headers.get("content-type")?.includes("application/json") ?? false;
  const parsed: unknown = isJson ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    const code = isRecord(parsed) && typeof parsed.error === "string" ? parsed.error : "";
    throw new ApiError(iconUploadError(code, res.status), res.status);
  }
}
