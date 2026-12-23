import { redactSecret } from "@/lib/infra/credential-header";
import { mcpConnectionAuth } from "@/lib/infra/mcp-connection-auth";
import { normalizeMcpEndpoint } from "@/lib/infra/mcp-policy";
import type { ProjectMcpServer } from "./project-mcp-config";

export async function projectMcpAuthorization(server: ProjectMcpServer) {
  const binding = server.integration;
  if (!binding) return { server, allowed: null as string[] | null, identity: server, redact: (value: unknown) => value };
  if (server.transport !== "http") throw new Error("integration bindings require HTTP MCP");
  let auth;
  try { auth = await mcpConnectionAuth(binding.provider ?? "mcp", { user: binding.user, connection: binding.connection }); }
  catch (error) {
    if ((error as { code?: unknown }).code === "required_fields_missing") throw new Error("project MCP connection requires private setup in MSO Integrations");
    throw error;
  }
  if (normalizeMcpEndpoint(server.url) !== auth.endpoint) throw new Error("project MCP endpoint does not match the private connection");
  const { secret } = auth, authorized = { ...server, headers: { ...server.headers, ...auth.headers } };
  return {
    server: authorized,
    // Compared to notice a changed connection. A renewed token of the same sign-in is not a change.
    identity: auth.grant ? { ...server, headers: { ...server.headers, "x-mso-grant": auth.grant } } : authorized,
    allowed: auth.allowed,
    // A downstream server can echo credentials in descriptions, errors or results.
    redact: (value: unknown) => secret ? redactSecret(value, secret) : value,
  };
}
