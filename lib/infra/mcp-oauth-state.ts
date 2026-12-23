import { IntegrationError, selectConnection, type ConnectionSelector, type IntegrationConnection, type IntegrationState } from "./identity";
import { isMcpProvider, mcpEndpoint } from "./mcp-endpoints";
import type { McpGrant } from "./mcp-oauth-types";

export const usesMcpOAuth = (c: Pick<IntegrationConnection, "provider" | "authMethod" | "source">) => isMcpProvider(c.provider) && c.source === "direct" && c.authMethod === "oauth2";

export function clearMcpRuntime(c: IntegrationConnection) { delete c.mcpOAuth; delete c.mcpPending; }
/** A changed tool allowlist keeps the sign-in. A changed address drops it. */
export function dropStaleMcpRuntime(c: IntegrationConnection) { delete c.mcpPending; if (!currentGrant(c)) delete c.mcpOAuth; }

export function mcpOAuthTarget(state: IntegrationState, provider: string, selector: ConnectionSelector) {
  const { user, connection: c } = selectConnection(state, provider, selector);
  if (!usesMcpOAuth(c) || c.sharedFrom) throw new IntegrationError("mcp_oauth_connection_required", 409);
  return { user, c };
}

/** The grant is tied to one address, so a changed endpoint can never receive an old token. */
export function currentGrant(c: IntegrationConnection): McpGrant | null {
  try { return c.mcpOAuth?.endpoint === mcpEndpoint(c.provider, c.values) ? c.mcpOAuth : null; } catch { return null; }
}

export function mcpConnectionMetadata(c: IntegrationConnection) {
  if (!usesMcpOAuth(c)) return {};
  let configured = true;
  try { mcpEndpoint(c.provider, c.values); } catch { configured = false; }
  const grant = currentGrant(c), signedIn = grant?.state === "connected";
  const pending = !!c.mcpPending && c.mcpPending.expiresAt > Date.now() && c.mcpPending.connectionRevision === c.revision;
  return {
    ...(signedIn || !configured ? {} : { state: pending ? "authorization-pending" : grant ? "reauthorization-required" : "authorization-required" }),
    mcpSignIn: { signedIn, issuer: grant?.issuer ?? null, permissions: grant?.scope ? grant.scope.split(" ") : [] },
  };
}

export function validateMcpRuntime(c: IntegrationConnection) {
  if (!c.mcpOAuth && !c.mcpPending) return;
  const g = c.mcpOAuth, p = c.mcpPending, https = (value: unknown) => typeof value === "string" && value.startsWith("https://");
  const token = (value: unknown) => typeof value === "string" && value.length <= 16_384 && !/[^\x21-\x7e]/.test(value);
  const valid = usesMcpOAuth(c) && !c.sharedFrom
    && (!g || (!!g.id && https(g.endpoint) && https(g.tokenEndpoint) && !!g.clientId && token(g.accessToken) && (g.refreshToken === null || token(g.refreshToken)) && ["connected", "reauthorization-required"].includes(g.state)))
    && (!p || (/^[a-f0-9]{64}$/.test(p.stateHash) && /^[a-f0-9]{64}$/.test(p.bindingHash) && https(p.endpoint) && https(p.tokenEndpoint) && Number.isFinite(p.expiresAt) && !!p.actor));
  if (!valid) throw new IntegrationError("invalid_mcp_runtime_store");
}
