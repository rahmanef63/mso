import { defineV3Tool } from "@/lib/capabilities/registry";
import { V3ActionError } from "@/lib/capabilities/response";
import type { CapabilityTool } from "@/lib/capabilities/tool";
import { fromLegacyTool, pickStr, requireLegacyTool, stripV3ControlArgs } from "./legacy-delegate";

const TARGET_PROPERTIES = {
  project: { type: "string", description: "Exact project id, path, name, or alias from projects_list." },
  project_id: { type: "string", description: "Alias for project. Both project and project_id are accepted." },
};

function projectArgs(args: Record<string, unknown>): Record<string, unknown> {
  const provided = typeof args.project === "string" && args.project ? args.project : undefined;
  const alias = typeof args.project_id === "string" && args.project_id ? args.project_id : undefined;
  if (provided && alias && provided !== alias) {
    throw new V3ActionError("INVALID_ARGUMENT", "project and project_id must match", { protocolError: true });
  }
  const rest = stripV3ControlArgs(args);
  delete rest.project;
  delete rest.project_id;
  const project = pickStr(args, "project_id", "project");
  return project === undefined ? rest : { ...rest, project };
}

function legacySchema(legacyName: string) {
  const schema = requireLegacyTool(legacyName).inputSchema;
  const required = (schema.required ?? []).filter((key) => key !== "project" && key !== "action");
  return {
    properties: {
      ...schema.properties,
      project_id: { type: "string", description: "Alias for project. Both project and project_id are accepted." },
    },
    ...(required.length ? { required } : {}),
  };
}

function legacyAction(
  id: string,
  action: string,
  legacyName: string,
  description: string,
  options: { audit?: { action: "exec.run"; targetArg?: string }; claimLegacyAlias?: boolean; mapArgs?: (args: Record<string, unknown>) => Record<string, unknown> } = {},
) {
  return fromLegacyTool({
    id,
    action,
    legacyName,
    description,
    ...legacySchema(legacyName),
    ...options,
    mapArgs: options.mapArgs ?? projectArgs,
  });
}

function manageArgs(actionName: "inspect" | "upsert" | "delete") {
  return (args: Record<string, unknown>): Record<string, unknown> => ({
    ...projectArgs(args),
    action: actionName,
  });
}

function manageAction(action: string, description: string, claimLegacyAlias: boolean) {
  return legacyAction("mcp." + action, action, "project_mcp_manage", description, {
    claimLegacyAlias,
    mapArgs: manageArgs(action as "inspect" | "upsert" | "delete"),
  });
}

export const V3_DATABASE_TOOL: CapabilityTool = defineV3Tool({
  name: "mso_database",
  title: "Convex Database",
  category: "database",
  description:
    "Run Convex database operations for one validated project through its official Convex MCP server. " +
    "Status and tool discovery expose deployment availability and schemas. Query executes read-only one-off JavaScript queries, " +
    "while call invokes a discovered tool. MSO pins the project directory, rejects cross-project selectors, and preserves provider safety rules.",
  properties: TARGET_PROPERTIES,
  actions: [
    legacyAction(
      "database.status",
      "status",
      "project_database_status",
      "Read Convex availability and status for one validated project.",
    ),
    legacyAction(
      "database.tools",
      "tools",
      "project_database_tools",
      "List supported official Convex MCP tool schemas for one project deployment.",
    ),
    legacyAction(
      "database.query",
      "query",
      "project_database_query",
      "Run a read-only Convex one-off query against one validated project.",
      { audit: { action: "exec.run", targetArg: "project" } },
    ),
    legacyAction(
      "database.call",
      "call",
      "project_database_call",
      "Call one discovered official Convex MCP tool for one validated project.",
    ),
  ],
});

export const V3_MCP_TOOL: CapabilityTool = defineV3Tool({
  name: "mso_mcp",
  title: "Project MCP",
  category: "mcp",
  description:
    "Use one exact project or @host and server. Use tools with query for name terms. Clarify ambiguous matches. Call a known approved tool directly. " +
    "Mutations require the revision from inspect and preserve unrelated servers. " +
    "Configuration, environment, headers, and credentials stay server-side; project MCP tools never enter the global catalog.",
  properties: {
    ...TARGET_PROPERTIES,
    query: requireLegacyTool("project_mcp_tools").inputSchema.properties.query,
    cursor: requireLegacyTool("project_mcp_tools").inputSchema.properties.cursor,
    limit: requireLegacyTool("project_mcp_tools").inputSchema.properties.limit,
    refresh: requireLegacyTool("project_mcp_tools").inputSchema.properties.refresh,
    arguments: requireLegacyTool("project_mcp_call").inputSchema.properties.arguments,
  },
  actions: [
    manageAction("inspect", "Inspect MCP bindings and current revision for one exact project or @host.", true),
    manageAction("upsert", "Install or update one MCP binding using the revision from inspect.", false),
    manageAction("delete", "Remove one MCP binding using the revision from inspect.", false),
    legacyAction(
      "mcp.tools",
      "tools",
      "project_mcp_tools",
      "List one server page. Query by exact tool ID or all name terms. Keep query with nextCursor. Discovery never executes a tool.",
    ),
    legacyAction(
      "mcp.call",
      "call",
      "project_mcp_call",
      "Call one tool on one project or @host MCP server with server-side credentials.",
    ),
  ],
});
