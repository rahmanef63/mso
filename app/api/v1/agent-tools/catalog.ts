import { resolveActionSpec } from "@/lib/capabilities/action-validate";
import type { Scope } from "@/lib/capabilities/scope";
import type { CapabilityTool } from "@/lib/capabilities/tool";
import { TOOLS } from "@/lib/mcp/tools";
import { visibleV3Actions } from "@/lib/mcp/v3/descriptor";
import { legacyCallsAllowed, mcpCatalogMode } from "@/lib/mcp/v3/mode";

// The CLI accepts only names the dispatcher can resolve. Legacy names still
// respect the deployment switch even when a client cached an older catalog.
export async function cliTool(name: string): Promise<CapabilityTool | undefined> {
  if (name.startsWith("mso_") && mcpCatalogMode() === "v3") {
    const domain = (await import("@/lib/mcp/v3/catalog")).V3_TOOLS_BY_NAME.get(name);
    if (domain) return domain;
  }
  return legacyCallsAllowed() ? TOOLS.find(tool => tool.name === name) : undefined;
}

export function cliToolPolicy(tool: CapabilityTool, callerScope: Scope) {
  if (!tool.actions) return { scope: tool.scope, approvalRequired: tool.scope !== "read" };
  const cliActions = visibleV3Actions(tool, callerScope).map(({ action, scope, canonicalTool }) =>
    ({ action, scope, canonicalTool }));
  if (!cliActions.length) return null;
  // A client that does not understand action scopes must ask conservatively.
  const scope: Scope = cliActions.some(a => a.scope === "exec") ? "exec"
    : cliActions.some(a => a.scope === "write") ? "write" : "read";
  return { scope, approvalRequired: scope !== "read", cliActions,
    defaultAction: cliActions.some(a => a.action === tool.defaultAction) ? tool.defaultAction : undefined };
}

export function cliRequiredScope(tool: CapabilityTool, input: Record<string, unknown>): Scope | null {
  if (!tool.actions) return tool.scope;
  const resolved = resolveActionSpec(tool, input);
  return resolved.ok && !resolved.spec.hiddenInDefault ? resolved.spec.scope : null;
}
