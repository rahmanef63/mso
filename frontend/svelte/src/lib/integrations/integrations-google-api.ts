import { ApiError, isRecord, requestJson } from "./integrations-workspace-api.ts";
import { manageErrorMessage, type ConnectionRef } from "./integrations-manage-api.ts";
import { googleConsentUrl } from "./integrations-google-schema.ts";
import { detectShellBridge, type ShellBridge } from "../shell-bridge.ts";

/**
 * Google actions on one named connection. Bind, disconnect and verify are `mode: "execute"`
 * operations on `/api/v1/integrations`; consent starts at `/api/integrations/google/start`,
 * which only answers a same-origin request from the installation's public HTTPS origin.
 */
const GOOGLE_ERRORS: Record<string, string> = {
  google_app_setup_required: "Finish the Google OAuth app's private setup first.",
  google_app_required: "Choose a configured Google OAuth app owned by this same credential owner.",
  google_disconnect_before_app_change: "Disconnect this Google account before changing its OAuth app.",
  google_account_changed_disconnect_first: "Reconnect with the same Google account, or disconnect first to switch accounts.",
  google_reauthorization_required: "Google authorization expired or changed. Reconnect with Google.",
  google_required_scope_missing: "Google did not grant the required read-only permission. Reconnect and review the requested scope.",
  google_same_origin_required: "Open MSO at its configured public HTTPS address before connecting.",
  google_public_https_origin_required: "Configure this installation's public HTTPS origin before connecting.",
  invalid_google_request: "This Google connection cannot start consent. Refresh and retry.",
  connection_busy: "This connection is in use. Retry when the current operation finishes.",
};

export function googleErrorMessage(code: unknown, fallback: string): string {
  return typeof code === "string" && Object.hasOwn(GOOGLE_ERRORS, code) ? GOOGLE_ERRORS[code] : manageErrorMessage(code, fallback);
}

function failure(label: string) {
  return (status: number, body: unknown) => {
    const code = isRecord(body) ? body.error : undefined;
    return new ApiError(googleErrorMessage(code, `${label} failed (${status}).`), status);
  };
}

async function execute(
  ref: ConnectionRef, operation: string, args: Record<string, string>, label: string,
  signal: AbortSignal, fetcher: typeof fetch, bridge: ShellBridge,
): Promise<Record<string, unknown>> {
  const result = await requestJson("/api/v1/integrations", {
    method: "POST", label,
    body: { mode: "execute", user: ref.user, provider: ref.provider, connection: ref.connection, operation, arguments: args, confirm: true },
    responseError: failure(label),
  }, signal, fetcher, bridge);
  return isRecord(result) ? result : {};
}

const IDENTITY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export async function bindGoogleApp(
  ref: ConnectionRef, appConnection: string, signal = new AbortController().signal,
  fetcher: typeof fetch = fetch, bridge: ShellBridge = detectShellBridge(),
): Promise<void> {
  if (!IDENTITY.test(appConnection)) throw new ApiError("Choose a Google OAuth app first.", 400);
  await execute(ref, "google.bind", { appConnection }, "Google app choice", signal, fetcher, bridge);
}

export async function disconnectGoogle(
  ref: ConnectionRef, signal = new AbortController().signal,
  fetcher: typeof fetch = fetch, bridge: ShellBridge = detectShellBridge(),
): Promise<void> {
  await execute(ref, "google.disconnect", {}, "Google disconnect", signal, fetcher, bridge);
}

export type GoogleCheck = { ok: boolean | null; detail: string };

export async function verifyGoogle(
  ref: ConnectionRef, signal = new AbortController().signal,
  fetcher: typeof fetch = fetch, bridge: ShellBridge = detectShellBridge(),
): Promise<GoogleCheck> {
  const result = await execute(ref, "verify", {}, "Google access check", signal, fetcher, bridge);
  const detail = typeof result.detail === "string" && result.detail ? result.detail : "No detail returned.";
  return { ok: typeof result.ok === "boolean" ? result.ok : null, detail: googleErrorMessage(detail, detail) };
}

/** Ask the server for a one-time Google consent link. The link is checked before it is shown. */
export async function startGoogleAuthorization(
  ref: ConnectionRef, signal = new AbortController().signal,
  fetcher: typeof fetch = fetch, bridge: ShellBridge = detectShellBridge(),
): Promise<string> {
  const result = await requestJson("/api/integrations/google/start", {
    method: "POST", label: "Google consent",
    body: { user: ref.user, provider: ref.provider, connection: ref.connection },
    responseError: failure("Google consent"),
  }, signal, fetcher, bridge);
  const url = googleConsentUrl(isRecord(result) ? result.authorizationUrl : undefined);
  if (!url) throw new ApiError("The consent link was not a Google address, so it was not opened.", 502);
  return url;
}
