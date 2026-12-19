import type { McpAgentContext, RpcRequest } from "./dispatch-types";
import type { McpTool } from "./tool-kit";
import { recordApproval } from "./session-approval";
import { TOOLS_BY_NAME } from "./tools";
import { V3_TOOLS_BY_NAME, legacyCallsAllowed } from "./v3/catalog";
import { toolAllowedForProfile } from "./tool-contract";

const helpKeys = ["topic", "query", "limit"];
const discovery = new Set(["initialize", "notifications/initialized", "ping", "server/discover", "tools/list"]);
const safeRead = (tool: Pick<McpTool, "scope" | "annotations">) =>
  tool.scope === "read" && tool.annotations?.readOnlyHint === true &&
  !tool.annotations.destructiveHint && !tool.annotations.openWorldHint;

/** Use the public catalog for policy, but advertise only the approved arguments and actions. */
export function sessionCatalog(context: McpAgentContext): McpTool[] {
  const result: McpTool[] = [];
  for (const name of context.allowedTools ?? []) {
    if (!toolAllowedForProfile(name, context.toolProfile)) continue;
    const tool = V3_TOOLS_BY_NAME.get(name) ?? (legacyCallsAllowed() ? TOOLS_BY_NAME.get(name) : undefined);
    if (!tool) continue;
    if (name === "mso_help" && safeRead(tool) && !tool.actions) {
      const properties = Object.fromEntries(helpKeys.map(key => [key, tool.inputSchema.properties[key]]));
      result.push({ ...tool, description: "Search public tool descriptions. Access remains limited to this session's approved operations.",
        inputSchema: { type: "object", properties } });
      continue;
    }
    const project = context.toolArgumentConstraints?.[name]?.project?.[0];
    if (!project) continue;
    const modern = name === "mso_project", spec = tool.actions?.capabilities;
    if (modern ? !spec || !safeRead(spec) || spec.risk !== "read" || spec.hiddenInDefault
      : name !== "project_capabilities" || !safeRead(tool)) continue;
    const properties = {
      ...(modern ? { action: { type: "string", enum: ["capabilities"] } } : {}),
      project: { type: "string", enum: [project] },
    };
    result.push({ ...tool, scope: "read", actions: undefined, annotations: modern ? spec?.annotations : tool.annotations,
      description: "Read the selected project's public capability metadata.",
      inputSchema: { type: "object", properties, required: Object.keys(properties) } });
  }
  return result;
}

export async function allowSessionRpc(request: RpcRequest, context: McpAgentContext) {
  if (!context.sessionClient) return false;
  if (discovery.has(request.method ?? "")) return true;
  const name = request.params?.name;
  const args = request.params?.arguments ?? {};
  const tool = request.method === "tools/call" && sessionCatalog(context).find(row => row.name === name);
  const permitted = tool && name && typeof args === "object" && !Array.isArray(args) &&
    Object.keys(args).every(key => Object.hasOwn(tool.inputSchema.properties, key)) &&
    (name === "mso_help"
      ? Object.entries(args).every(([key, value]) => key === "limit"
        ? Number.isInteger(value) && Number(value) >= 1 && Number(value) <= 15
        : typeof value === "string" && value.length <= 256)
      : args.project === context.toolArgumentConstraints?.[name]?.project?.[0] &&
        (name === "project_capabilities" || args.action === "capabilities"));
  await recordApproval(permitted ? "use" : "refused", context.sessionClient, undefined,
    permitted && name ? context.toolArgumentConstraints?.[name]?.project?.[0] : null);
  return Boolean(permitted);
}
