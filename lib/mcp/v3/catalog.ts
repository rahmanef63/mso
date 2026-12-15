import { createCapabilityRegistry, type CapabilityRegistry } from "@/lib/capabilities/registry";
import type { CapabilityTool } from "@/lib/capabilities/tool";
import { createHelpTool } from "./tools-v3-help";
import { V3_TERMINAL_TOOL } from "./tools-v3-terminal";
import { V3_SYSTEM_TOOL } from "./tools-v3-system";
import { V3_APPS_TOOL, V3_BROWSER_TOOL } from "./tools-v3-apps-browser";
import { V3_PROJECT_TOOL } from "./tools-v3-project";
import { V3_DATABASE_TOOL, V3_MCP_TOOL } from "./tools-v3-database-mcp";
import { V3_MEMORY_TOOL } from "./tools-v3-memory";
import { V3_SESSION_TOOL } from "./tools-v3-session";
import { V3_AGENT_TOOL } from "./tools-v3-agent";
import { V3_A2A_TOOL } from "./tools-v3-a2a";
import { V3_WORKFLOW_TOOL } from "./tools-v3-workflow";
import { V3_INTEGRATION_TOOL, V3_VAULT_TOOL } from "./tools-v3-integration-vault";
import { V3_INFRA_TOOL } from "./tools-v3-infra";
import { V3_SKILL_TOOL, V3_UI_TOOL } from "./tools-v3-skill-ui";
import { V3_ORGANIZATION_TOOL, V3_FORGE_TOOL } from "./tools-v3-org-forge";

let registryRef: CapabilityRegistry | undefined;

export const V3_HELP_TOOL: CapabilityTool = createHelpTool(() => {
  if (!registryRef) throw new Error("V3_REGISTRY not initialized");
  return registryRef;
});

/**
 * Canonical MSO MCP V3 public catalog (20 consolidated domain tools covering 100%
 * of legacy capabilities with per-action scope, validation, rate limits, and audit).
 */
export const V3_TOOLS: readonly CapabilityTool[] = [
  V3_TERMINAL_TOOL,
  V3_SYSTEM_TOOL,
  V3_APPS_TOOL,
  V3_BROWSER_TOOL,
  V3_PROJECT_TOOL,
  V3_DATABASE_TOOL,
  V3_MEMORY_TOOL,
  V3_SESSION_TOOL,
  V3_AGENT_TOOL,
  V3_A2A_TOOL,
  V3_WORKFLOW_TOOL,
  V3_INTEGRATION_TOOL,
  V3_INFRA_TOOL,
  V3_MCP_TOOL,
  V3_VAULT_TOOL,
  V3_SKILL_TOOL,
  V3_UI_TOOL,
  V3_ORGANIZATION_TOOL,
  V3_FORGE_TOOL,
  V3_HELP_TOOL,
];

export const V3_REGISTRY: CapabilityRegistry = createCapabilityRegistry(V3_TOOLS);
registryRef = V3_REGISTRY;

export const V3_TOOLS_BY_NAME: ReadonlyMap<string, CapabilityTool> = new Map(
  V3_TOOLS.map((tool) => [tool.name, tool]),
);

export { mcpCatalogMode, legacyCallsAllowed, type McpCatalogMode } from "./mode";
