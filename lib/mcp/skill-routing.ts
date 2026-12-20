import { createHash } from "node:crypto";
import type { CapabilityRunContext } from "@/lib/capabilities/tool";
import { ambiguousIntent, restrictToReads } from "@/lib/skills/intent";
import { visibleToolsForProfile } from "./tool-contract";
import { MCP_TOOLSET_VERSION } from "./toolset";
import { checkedSkillCursor } from "@/lib/skills/catalog-cursor";
import { searchSkillMemory } from "@/lib/skills/search";
import { opt, str, type McpTool } from "./tool-kit";

export function scoringPartition(c: CapabilityRunContext, project?: string) {
  return createHash("sha256").update(JSON.stringify([
    MCP_TOOLSET_VERSION, c.toolProfile, c.scope, c.actor, c.principal, c.sessionId, c.tenantContext,
    c.authorizationGrant, c.allowedTools, c.toolArgumentConstraints, project,
  ])).digest("hex");
}

export function searchTools(all: readonly McpTool[], c: CapabilityRunContext, readOnly: boolean) {
  return visibleToolsForProfile(all, c.scope, c.toolProfile)
    .filter(t => !c.allowedTools || c.allowedTools.includes(t.name))
    .filter(t => !readOnly || (t.scope === "read" && t.annotations?.readOnlyHint && !t.annotations.destructiveHint));
}

export function workflowSearch(all: McpTool[], c: CapabilityRunContext, intent: string, constraints: string | undefined,
  route: { catalogMatched: boolean; tools: readonly string[] }) {
  const readOnly = restrictToReads(intent) || restrictToReads(constraints ?? "");
  const tools = searchTools(all, c, readOnly);
  const exact = tools.find(t => t.name === intent);
  const catalogMatched = !readOnly && !ambiguousIntent(intent) && route.catalogMatched && !exact;
  const routedTools = exact ? [exact] : catalogMatched
    ? tools.filter(t => route.tools.includes(t.name) || t.name === "workflow_start") : tools;
  return { tools, routedTools, readOnly, catalogMatched };
}

export const searchVisibleSkills: McpTool["run"] = async (a, context) => {
  const { TOOLS } = await import("./tools");
  const query = str(a, "query");
  const visible = searchTools(TOOLS, context, restrictToReads(query));
  return searchSkillMemory(query, {
    cursor: checkedSkillCursor(opt(a, "cursor")), cachePartition: scoringPartition(context),
    ...(context.actor ? { recipeAccess: { actor: context.actor, scope: context.scope } } : {}),
    topK: typeof a.top_k === "number" ? a.top_k : undefined,
    includeUntrusted: a.include_untrusted === true,
    toolDocs: visible.map((t) => ({ name: t.name, description: t.description, scope: t.scope, inputSchema: t.inputSchema })),
  });
};
