import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mutateIntegrationState, readIntegrationState } from "./connection-storage";
import { assertGoogleActor } from "./google-oauth-flow";
import type { GoogleActor } from "./google-native-types";
import { assertNotBusy, IntegrationError, type ConnectionSelector } from "./identity";
import { discoverMcpAuthorization, registerMcpClient, requestMcpTokens } from "./mcp-oauth-http";
import { mcpOAuthTarget, usesMcpOAuth } from "./mcp-oauth-state";
import { mcpEndpoint } from "./mcp-endpoints";

export const MCP_FLOW_TTL = 10 * 60_000;
export const MCP_CALLBACK_PATH = "/api/integrations/mcp/callback";
export const MCP_CLIENT_PATH = "/api/integrations/mcp/client-metadata";
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
export const mcpFlowCookie = (state: string) => "__Host-mso-mcp-" + hash(state).slice(0, 16);
const invalid = () => new IntegrationError("mcp_authorization_expired_or_invalid", 401);

export function mcpPublicOrigin(): string {
  try {
    const url = new URL(process.env.OS_PUBLIC_ORIGIN || "");
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/") throw new Error();
    return url.origin;
  } catch { throw new IntegrationError("public_https_origin_required", 409); }
}

/** What an authorization server shows and checks about this installation. It holds nothing private. */
export function mcpClientMetadata() {
  const origin = mcpPublicOrigin();
  return {
    client_name: "MSO", client_uri: origin, redirect_uris: [origin + MCP_CALLBACK_PATH],
    grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none",
  };
}
export const mcpClientDocument = () => ({ client_id: mcpPublicOrigin() + MCP_CLIENT_PATH, ...mcpClientMetadata() });

async function assertActor(actor: GoogleActor) {
  try { await assertGoogleActor(actor); } catch { throw invalid(); }
}

export async function beginMcpAuthorization(provider: string, selection: ConnectionSelector, actor: GoogleActor) {
  await assertActor(actor);
  const redirectUri = mcpPublicOrigin() + MCP_CALLBACK_PATH;
  const target = mcpOAuthTarget(await readIntegrationState(), provider, selection), uid = target.c.uid, revision = target.c.revision;
  const endpoint = mcpEndpoint(provider, target.c.values);
  const server = await discoverMcpAuthorization(endpoint);
  if (!server.acceptsMetadataDocument && !server.registrationEndpoint) throw new IntegrationError("mcp_oauth_client_unsupported", 409);
  const clientId = server.acceptsMetadataDocument ? mcpClientDocument().client_id : await registerMcpClient(server.registrationEndpoint!, mcpClientMetadata());
  const state = randomBytes(32).toString("base64url"), binding = randomBytes(32).toString("base64url"), verifier = randomBytes(48).toString("base64url");
  await mutateIntegrationState((d) => {
    const { c } = mcpOAuthTarget(d, provider, selection);
    assertNotBusy(c);
    if (c.uid !== uid || c.revision !== revision) throw new IntegrationError("connection_changed_reopen_setup", 409);
    c.mcpPending = {
      stateHash: hash(state), bindingHash: hash(binding), verifier, expiresAt: Date.now() + MCP_FLOW_TTL, connectionUid: uid, connectionRevision: revision,
      endpoint, issuer: server.issuer, tokenEndpoint: server.tokenEndpoint, clientId, redirectUri, issRequired: server.issRequired, actor,
    };
  });
  const url = new URL(server.authorizationEndpoint);
  const params = {
    response_type: "code", client_id: clientId, redirect_uri: redirectUri, state, resource: endpoint,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", ...(server.scope ? { scope: server.scope } : {}),
  };
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  // Returned only to the signed-in owner's browser, never by an MCP tool.
  return { authorizationUrl: url.href, issuer: server.issuer, cookieName: mcpFlowCookie(state), binding, expiresIn: MCP_FLOW_TTL / 1000 };
}

export async function completeMcpAuthorization(input: { state: string; binding: string; code?: string; iss?: string; denied?: boolean }) {
  const { state, binding, code, iss, denied } = input;
  if (![state, binding].every((value) => /^[A-Za-z0-9_-]{43}$/.test(value)) || (!denied && (!code || code.length > 4096 || /[^\x21-\x7e]/.test(code)))) throw invalid();
  const claimed = await mutateIntegrationState((d) => {
    for (const [user, owner] of Object.entries(d.users)) for (const rows of Object.values(owner.connections)) for (const c of Object.values(rows)) {
      const p = c.mcpPending;
      if (!p || !usesMcpOAuth(c) || p.stateHash !== hash(state)) continue;
      if (p.bindingHash !== hash(binding) || p.expiresAt <= Date.now() || p.connectionUid !== c.uid || p.connectionRevision !== c.revision || p.redirectUri !== mcpPublicOrigin() + MCP_CALLBACK_PATH) throw invalid();
      // RFC 9207: a code issued by another server must not be sent to this one.
      if (iss !== undefined ? iss !== p.issuer : p.issRequired) throw invalid();
      delete c.mcpPending; // Used once, before any request. A failure needs a new sign-in.
      return { user, provider: c.provider, connection: c.id, pending: p };
    }
    throw invalid();
  });
  const { pending, ...ref } = claimed;
  await assertActor(pending.actor);
  if (denied) throw new IntegrationError("mcp_consent_denied", 403);
  const tokens = await requestMcpTokens(pending.tokenEndpoint, {
    grant_type: "authorization_code", code: code!, redirect_uri: pending.redirectUri, client_id: pending.clientId, code_verifier: pending.verifier, resource: pending.endpoint,
  });
  await mutateIntegrationState(async (d) => {
    await assertActor(pending.actor);
    const { c } = mcpOAuthTarget(d, ref.provider, ref);
    assertNotBusy(c);
    if (c.uid !== pending.connectionUid || c.revision !== pending.connectionRevision) throw invalid();
    c.mcpOAuth = {
      id: randomUUID(),
      endpoint: pending.endpoint, issuer: pending.issuer, tokenEndpoint: pending.tokenEndpoint, clientId: pending.clientId,
      ...tokens, scope: tokens.scope ?? "", state: "connected", updatedAt: Date.now(),
    };
    c.revision++; c.updatedAt = Date.now(); delete c.lastCheck; delete c.verifiedAt;
  });
  return ref;
}
