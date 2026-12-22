import { defineV3Tool } from "@/lib/capabilities/registry";
import { V3ActionError } from "@/lib/capabilities/response";
import type { CapabilityTool } from "@/lib/capabilities/tool";
import type { CapabilityActionSpec } from "@/lib/capabilities/v3-types";
import { fromLegacyTool, pickStr, requireLegacyTool, stripV3ControlArgs } from "./legacy-delegate";

const propsOf = (legacyName: string) => requireLegacyTool(legacyName).inputSchema.properties;
const reqOf = (legacyName: string) => requireLegacyTool(legacyName).inputSchema.required ?? [];

function unionProps(specs: readonly CapabilityActionSpec[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const spec of specs) {
    for (const [key, schema] of Object.entries(spec.properties ?? {})) {
      const prev = out[key] as { enum?: unknown } | undefined;
      const next = schema as { enum?: unknown };
      if (!prev || (Array.isArray(next.enum) && !Array.isArray(prev.enum))) out[key] = schema;
    }
  }
  return out;
}

const manageLegacyProps = requireLegacyTool("integration_manage").inputSchema.properties as Record<string, { enum?: unknown }>;
const { action: manageActionField, ...manageBase } = manageLegacyProps;
const manageActionEnum = Array.isArray(manageActionField?.enum) ? manageActionField.enum : [];
const manageProps: Record<string, unknown> = {
  ...manageBase,
  manage_action: { type: "string", enum: manageActionEnum, description: "Management action to run." },
  operation: { type: "string", enum: manageActionEnum, description: "Alias for manage_action." },
};

const integrationActions: CapabilityActionSpec[] = [
  fromLegacyTool({
    id: "integration.connections",
    action: "connections",
    legacyName: "connections_list",
    description: "List safe connection inventory: masked infrastructure providers plus optional project MCP aliases and Convex database detection.",
    properties: propsOf("connections_list"),
    required: reqOf("connections_list"),
  }),
  fromLegacyTool({
    id: "integration.query",
    action: "query",
    legacyName: "integration_query",
    description: "Read credential users, providers, named connections, source guidance and broker metadata. Never returns keys.",
    properties: propsOf("integration_query"),
    required: reqOf("integration_query"),
  }),
  fromLegacyTool({
    id: "integration.manage",
    action: "manage",
    legacyName: "integration_manage",
    description: "Manage credential users, bindings, variables and named connections. Pass the management action in manage_action or operation; confirm=true is required. Credential values are forbidden; use setup_open for private entry.",
    properties: manageProps,
    required: ["confirm"],
    mapArgs: (args) => {
      const out = stripV3ControlArgs(args);
      const manageAction = pickStr(args, "manage_action", "operation");
      delete out.manage_action;
      delete out.operation;
      if (!manageAction) throw new V3ActionError("MISSING_ARGUMENT", "integration.manage needs { manage_action }", { protocolError: true });
      out.action = manageAction;
      return out;
    },
  }),
  fromLegacyTool({
    id: "integration.setup_open",
    action: "setup_open",
    legacyName: "integration_setup_open",
    description: "Open private credential setup UI for one user, provider and connection. Credentials are entered only in the MSO form, never in tool arguments.",
    properties: propsOf("integration_setup_open"),
    required: reqOf("integration_setup_open"),
  }),
  fromLegacyTool({
    id: "integration.execute",
    action: "execute",
    legacyName: "integration_execute",
    description: "Execute a bounded operation on an explicit user, provider and named connection. Confirmation or verification applies; credentials stay out of arguments.",
    properties: propsOf("integration_execute"),
    required: reqOf("integration_execute"),
  }),
];

export const V3_INTEGRATION_TOOL: CapabilityTool = defineV3Tool({
  name: "mso_integration",
  title: "Integrations",
  description: "Manage native credential users, connections, and bounded provider actions through one capability. Inspect masked connection metadata, open private credential setup UI, manage users and bindings, and execute approved operations with explicit confirmations. Credential values are forbidden in arguments and are never returned by this tool.",
  category: "integration",
  properties: unionProps(integrationActions),
  actions: integrationActions,
});

const vaultActions: CapabilityActionSpec[] = [
  fromLegacyTool({
    id: "vault.read",
    action: "read",
    legacyName: "project_agent_vault_read",
    description: "Read one repository agent-progress vault snapshots and note metadata. Optional note must be an exact path returned by this tool.",
    properties: { ...propsOf("project_agent_vault_read"), project_id: { type: "string", description: "Alias for project." } },
    mapArgs: (args) => {
      const out = stripV3ControlArgs(args);
      const project = pickStr(args, "project", "project_id");
      if (!project) throw new V3ActionError("MISSING_ARGUMENT", "vault.read needs { project }", { protocolError: true });
      delete out.project_id;
      out.project = project;
      return out;
    },
  }),
  fromLegacyTool({
    id: "vault.sync",
    action: "sync",
    legacyName: "project_agent_vault_sync",
    description: "Capture a bounded agent-progress snapshot into one repository separate private Markdown vault without editing the repository or running agents.",
    properties: { ...propsOf("project_agent_vault_sync"), project_id: { type: "string", description: "Alias for project." } },
    mapArgs: (args) => {
      const out = stripV3ControlArgs(args);
      const project = pickStr(args, "project", "project_id");
      if (!project) throw new V3ActionError("MISSING_ARGUMENT", "vault.sync needs { project }", { protocolError: true });
      delete out.project_id;
      out.project = project;
      return out;
    },
  }),
];

export const V3_VAULT_TOOL: CapabilityTool = defineV3Tool({
  name: "mso_vault",
  title: "Agent Vault",
  description: "Read and refresh one repository separate agent-progress vault snapshots and note metadata. Vault content is repository progress documentation, not a secret store. Read returns snapshots and notes only. Sync captures bounded agent-progress sources into the separate private Markdown vault without editing the repository or running agents.",
  category: "vault",
  properties: unionProps(vaultActions),
  actions: vaultActions,
});
