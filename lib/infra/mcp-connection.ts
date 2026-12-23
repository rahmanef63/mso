import { callMcpServerTool, listMcpServerTools } from "@/lib/host/project-mcp-client";
import type { ProjectMcpServer } from "@/lib/host/project-mcp-config";
import { directConnectionValues, resolveIntegration } from "./connection-service";
import { IntegrationError, type ConnectionSelector } from "./identity";
import { parseMcpToolAllowlist } from "./mcp-policy";
import { mcpEndpoint, type McpProviderId } from "./mcp-endpoints";

async function serverFrom(selector: ConnectionSelector, provider: McpProviderId): Promise<{ server: ProjectMcpServer; allowed: string[] | null }> {
  const route = await resolveIntegration(provider, selector), pinned = { user: route.user, connection: route.id };
  const values = await directConnectionValues(provider, pinned);
  return {
    server: { name: "integration-mcp", transport: "http", url: mcpEndpoint(provider, values), headers: {}, integration: { ...(provider === "mcp" ? {} : { provider }), ...pinned }, oauthConfigured: false },
    allowed: parseMcpToolAllowlist(values.allowedTools),
  };
}

export async function listNamedMcpConnectionTools(selector: ConnectionSelector, provider: McpProviderId = "mcp") {
  const { server, allowed } = await serverFrom(selector, provider);
  const tools = await listMcpServerTools(server);
  return allowed ? tools.filter((tool) => allowed.includes(tool.name)) : tools;
}

export async function callNamedMcpConnectionTool(selector: ConnectionSelector, tool: string, args: Record<string, unknown>, provider: McpProviderId = "mcp") {
  const { server, allowed } = await serverFrom(selector, provider);
  if (!/^[A-Za-z0-9_.-]{1,128}$/.test(tool)) throw new IntegrationError("invalid_tool_arguments");
  if (allowed && !allowed.includes(tool)) throw new IntegrationError("mcp_tool_not_allowed", 403);
  return callMcpServerTool(server, tool, args);
}
