import { ApiError, isRecord, requestJson } from "./integrations-workspace-api.ts";
import { manageErrorMessage, type ConnectionRef } from "./integrations-manage-api.ts";
import { mcpSignInUrl } from "./integrations-mcp-schema.ts";
import { detectShellBridge, type ShellBridge } from "../shell-bridge.ts";

/** Sign in, sign out and tool checks for one named MCP connection. */
const ERRORS: Record<string, string> = {
  connection_busy: "This connection is in use. Retry when the current operation finishes.",
  invalid_mcp_request: "This connection cannot start a sign-in. Refresh and retry.",
  mcp_oauth_client_unsupported: "This server accepts only apps registered with it in advance, so MSO cannot sign in. Use an access token instead.",
  mcp_oauth_metadata_invalid: "The server's sign-in details do not match its address, so MSO stopped.",
  mcp_oauth_not_supported: "This server does not describe an OAuth sign-in. Use an access token, or the open server method.",
  mcp_oauth_pkce_required: "This server does not support the secure sign-in method (PKCE S256) MSO requires.",
  mcp_oauth_registration_refused: "The server refused to register MSO as an app. Use an access token instead.",
  mcp_oauth_token_refused: "The server refused to issue a token. Sign in again.",
  mcp_oauth_unavailable: "The server did not answer. Check its address and retry.",
  mcp_reauthorization_required: "The sign-in expired or was removed. Sign in again.",
  mcp_same_origin_required: "Open MSO at its configured public HTTPS address before signing in.",
  mcp_sign_in_required: "Sign in to this MCP server first.",
  owner_required: "Only an Owner can sign in to an MCP server.",
  public_https_origin_required: "Set OS_PUBLIC_ORIGIN to this installation's public HTTPS address before signing in.",
  required_fields_missing: "Finish the connection's setup first.",
};

export function mcpErrorMessage(code: unknown, fallback: string): string {
  return typeof code === "string" && Object.hasOwn(ERRORS, code) ? ERRORS[code] : manageErrorMessage(code, fallback);
}

const failure = (label: string) => (status: number, body: unknown) =>
  new ApiError(mcpErrorMessage(isRecord(body) ? body.error : undefined, `${label} failed (${status}).`), status);

async function execute(ref: ConnectionRef, operation: string, label: string, signal: AbortSignal, fetcher: typeof fetch, bridge: ShellBridge): Promise<Record<string, unknown>> {
  const result = await requestJson("/api/v1/integrations", {
    method: "POST", label, responseError: failure(label),
    body: { mode: "execute", user: ref.user, provider: ref.provider, connection: ref.connection, operation, arguments: {}, confirm: true },
  }, signal, fetcher, bridge);
  return isRecord(result) ? result : {};
}

export async function startMcpSignIn(ref: ConnectionRef, signal = new AbortController().signal, fetcher: typeof fetch = fetch, bridge: ShellBridge = detectShellBridge()): Promise<{ href: string; host: string }> {
  const result = await requestJson("/api/integrations/mcp/start", {
    method: "POST", label: "MCP sign-in", responseError: failure("MCP sign-in"),
    body: { user: ref.user, provider: ref.provider, connection: ref.connection },
  }, signal, fetcher, bridge);
  const link = mcpSignInUrl(isRecord(result) ? result.authorizationUrl : undefined);
  if (!link) throw new ApiError("The sign-in link was not a valid HTTPS address, so it was not opened.", 502);
  return link;
}

export async function signOutMcp(ref: ConnectionRef, signal = new AbortController().signal, fetcher: typeof fetch = fetch, bridge: ShellBridge = detectShellBridge()): Promise<void> {
  await execute(ref, "mcp.disconnect", "MCP sign-out", signal, fetcher, bridge);
}

export async function verifyConnection(ref: ConnectionRef, signal = new AbortController().signal, fetcher: typeof fetch = fetch, bridge: ShellBridge = detectShellBridge()): Promise<{ ok: boolean | null; detail: string }> {
  const result = await execute(ref, "verify", "Connection check", signal, fetcher, bridge);
  return { ok: typeof result.ok === "boolean" ? result.ok : null, detail: typeof result.detail === "string" && result.detail ? result.detail : "No detail returned." };
}
