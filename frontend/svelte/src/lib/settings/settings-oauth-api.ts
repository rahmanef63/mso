import { ApiError } from "../host-api.ts";
export { ApiError };
import { detectShellBridge } from "../shell-bridge.ts";
import type { ShellBridge } from "../shell-bridge.ts";
import { isRecord, requestJson } from "./settings-request.ts";

// ---------------------------------------------------------------------------
// Subscription provider OAuth (device code)
// ---------------------------------------------------------------------------
// `POST /api/oauth/[provider]` with `{ action: "start" | "poll", select?: boolean }`.
// Only `openai` (Codex device code) is wired server-side; anything else answers
// 400 "<provider> OAuth is not supported yet". Connecting and selecting are two
// separate decisions: `select: true` on the successful poll switches the active
// provider, omitting it keeps the current one.

export type OAuthProviderId = "openai";

export const OAUTH_PROVIDERS: ReadonlyArray<{ id: OAuthProviderId; label: string }> = [
  { id: "openai", label: "OpenAI (Codex subscription)" },
];

export type OAuthStart = {
  verificationUrl: string;
  userCode: string;
  intervalMs: number;
};

export type OAuthPollResult =
  | { status: "pending" }
  | { status: "connected"; slug: string; model: string; selected: boolean };

/** Device-code polling floor: a server that returns 0 must not spin the UI. */
export const OAUTH_MIN_INTERVAL_MS = 3_000;
export const OAUTH_DEFAULT_INTERVAL_MS = 5_000;
/** Cap the retry delay so a large server interval cannot park the poll forever. */
export const OAUTH_MAX_INTERVAL_MS = 30_000;

export function clampOAuthInterval(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return OAUTH_DEFAULT_INTERVAL_MS;
  return Math.min(OAUTH_MAX_INTERVAL_MS, Math.max(OAUTH_MIN_INTERVAL_MS, Math.round(raw)));
}

function oauthPath(provider: OAuthProviderId): string {
  return `/api/oauth/${provider}`;
}

function oauthError(raw: unknown, status: number): ApiError {
  const serverMsg = isRecord(raw) && typeof raw.error === "string" && raw.error.trim()
    ? raw.error.trim()
    : null;
  if (status === 401) return new ApiError("Your session is unavailable or this device no longer has access.", 401);
  if (status === 403) return new ApiError("Owner role is required to connect a subscription provider.", 403);
  if (status === 429) return new ApiError("Too many requests. Wait a moment and retry.", 429);
  if (status === 400 && serverMsg === "no_flow") {
    return new ApiError("The sign-in attempt expired. Start again.", 400);
  }
  if (status === 400 && serverMsg === "bad_action") {
    return new ApiError("The sign-in request was rejected.", 400);
  }
  return new ApiError(serverMsg ?? `Sign-in failed (${status}).`, status);
}

export async function startProviderOAuth(
  provider: OAuthProviderId,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  bridge: ShellBridge = detectShellBridge(),
): Promise<OAuthStart> {
  const raw = await requestJson(oauthPath(provider), {
    method: "POST",
    body: { action: "start" },
    label: "provider sign-in",
    timeoutMs: 20_000,
    signal,
    fetcher,
    bridge,
  });
  if (!isRecord(raw) || typeof raw.userCode !== "string" || !raw.userCode || typeof raw.verificationUrl !== "string") {
    throw new ApiError("The provider sign-in response is invalid.", 502);
  }
  // The verification URL is opened by the browser, so only https is acceptable.
  if (!/^https:\/\//i.test(raw.verificationUrl)) {
    throw new ApiError("The provider sign-in URL must be https.", 502);
  }
  return {
    verificationUrl: raw.verificationUrl,
    userCode: raw.userCode,
    intervalMs: clampOAuthInterval(raw.intervalMs),
  };
}

export async function pollProviderOAuth(
  provider: OAuthProviderId,
  select: boolean,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  bridge: ShellBridge = detectShellBridge(),
): Promise<OAuthPollResult> {
  let raw: unknown;
  try {
    raw = await requestJson(oauthPath(provider), {
      method: "POST",
      body: { action: "poll", select },
      label: "provider sign-in",
      timeoutMs: 20_000,
      signal,
      fetcher,
      bridge,
    });
  } catch (error) {
    // requestJson already maps transport/JSON failures; only reshape the HTTP error
    // body into the friendlier device-code copy.
    if (error instanceof ApiError && error.status >= 400) {
      throw oauthError({ error: error.message }, error.status);
    }
    throw error;
  }
  if (!isRecord(raw)) throw new ApiError("The provider sign-in response is invalid.", 502);
  if (raw.pending === true) return { status: "pending" };
  if (raw.ok !== true) throw new ApiError("The provider sign-in response is invalid.", 502);
  return {
    status: "connected",
    slug: typeof raw.slug === "string" ? raw.slug : "openai-codex",
    model: typeof raw.model === "string" ? raw.model : "",
    selected: raw.selected === true,
  };
}
