import { directConnectionValues, resolveIntegration } from "./connection-service";
import { credentialHeader } from "./credential-header";
import { IntegrationError, type ConnectionSelector } from "./identity";
import { mcpAccessToken } from "./mcp-oauth-tokens";
import { parseMcpToolAllowlist } from "./mcp-policy";
import { mcpEndpoint, type McpProviderId } from "./mcp-endpoints";

export type McpConnectionAuth = {
  endpoint: string; headers: Record<string, string>; secret: string | null; allowed: string[] | null;
  /** Names the sign-in behind a token, so renewing the token does not look like another account. */
  grant: string | null;
};

/** The address, credential and tool allowlist of one connection, read fresh for each request. */
export async function mcpConnectionAuth(provider: McpProviderId, selector: ConnectionSelector): Promise<McpConnectionAuth> {
  const route = await resolveIntegration(provider, selector), pinned = { user: route.user, connection: route.id };
  const values = await directConnectionValues(provider, pinned);
  const common = { endpoint: mcpEndpoint(provider, values), allowed: parseMcpToolAllowlist(values.allowedTools), grant: null };
  if (route.authMethod === "none") return { ...common, headers: {}, secret: null };
  if (route.authMethod === "oauth2") {
    const { token, grant } = await mcpAccessToken(provider, pinned);
    return { ...common, headers: { Authorization: `Bearer ${token}` }, secret: token, grant };
  }
  if (!values.accessToken) throw new IntegrationError("required_fields_missing");
  return { ...common, headers: credentialHeader(values, values.accessToken), secret: values.accessToken };
}
