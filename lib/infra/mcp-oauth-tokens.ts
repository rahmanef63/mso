import { mutateIntegrationState, readIntegrationState } from "./connection-storage";
import { assertNotBusy, IntegrationError, type ConnectionSelector } from "./identity";
import { requestMcpTokens } from "./mcp-oauth-http";
import { clearMcpRuntime, currentGrant, mcpOAuthTarget } from "./mcp-oauth-state";
import type { McpGrant } from "./mcp-oauth-types";

export async function disconnectMcp(provider: string, selector: ConnectionSelector) {
  return mutateIntegrationState((state) => {
    const { user, c } = mcpOAuthTarget(state, provider, selector);
    assertNotBusy(c);
    clearMcpRuntime(c);
    c.revision++; c.updatedAt = Date.now(); delete c.verifiedAt; delete c.lastCheck;
    return { user, provider, connection: c.id, disconnectedLocally: true, providerRevoked: false };
  });
}

export type McpToken = { token: string; grant: string };
const tokenOf = (grant: McpGrant): McpToken => ({ token: grant.accessToken, grant: grant.id });
const expiring = (grant: McpGrant) => grant.expiresAt !== null && grant.expiresAt <= Date.now() + 60_000;
const refreshing = new Map<string, Promise<McpToken>>();

async function refresh(provider: string, selector: ConnectionSelector): Promise<McpToken> {
  const lease = { id: crypto.randomUUID(), until: Date.now() + 60_000 };
  const held = await mutateIntegrationState((state) => {
    const { c } = mcpOAuthTarget(state, provider, selector), grant = currentGrant(c);
    if (!grant?.refreshToken || grant.state !== "connected") throw new IntegrationError("mcp_reauthorization_required", 401);
    // Another process may have refreshed while this one waited for the store.
    if (!expiring(grant)) return { grant, fresh: true };
    assertNotBusy(c);
    c.lease = lease;
    return { grant: { ...grant }, fresh: false };
  });
  if (held.fresh) return tokenOf(held.grant);
  let next: McpGrant | null = null, failure: unknown;
  try {
    const { grant } = held;
    const tokens = await requestMcpTokens(grant.tokenEndpoint, { grant_type: "refresh_token", refresh_token: grant.refreshToken!, client_id: grant.clientId, resource: grant.endpoint });
    next = { ...grant, ...tokens, scope: tokens.scope ?? grant.scope, refreshToken: tokens.refreshToken ?? grant.refreshToken, updatedAt: Date.now() };
  } catch (error) { failure = error; }
  await mutateIntegrationState((state) => {
    const { c } = mcpOAuthTarget(state, provider, selector);
    if (c.lease?.id !== lease.id) return;
    delete c.lease;
    if (next) c.mcpOAuth = next;
    else if (c.mcpOAuth && failure instanceof IntegrationError && failure.code === "mcp_reauthorization_required") {
      c.mcpOAuth = { ...c.mcpOAuth, accessToken: "", refreshToken: null, state: "reauthorization-required", updatedAt: Date.now() };
      delete c.verifiedAt;
    }
  });
  if (!next) throw failure;
  return tokenOf(next);
}

/** The access token for one signed-in connection, refreshed when it is about to expire. */
export async function mcpAccessToken(provider: string, selector: ConnectionSelector): Promise<McpToken> {
  const { user, c } = mcpOAuthTarget(await readIntegrationState(), provider, selector), grant = currentGrant(c);
  if (!grant) throw new IntegrationError("mcp_sign_in_required", 401);
  if (grant.state !== "connected") throw new IntegrationError("mcp_reauthorization_required", 401);
  if (!expiring(grant)) return tokenOf(grant);
  const pinned = { user, connection: c.id };
  const work = refreshing.get(c.uid) ?? refresh(provider, pinned).finally(() => refreshing.delete(c.uid));
  refreshing.set(c.uid, work);
  return work;
}
