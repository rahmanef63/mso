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

const orgManageProps = propsOf("organization_manage") as Record<string, { enum?: unknown }>;
const { action: orgActionField, ...orgBase } = orgManageProps;
const orgActionEnum = Array.isArray(orgActionField?.enum) ? orgActionField.enum : [];
const organizationManageProps: Record<string, unknown> = {
  ...orgBase,
  manage_action: { type: "string", enum: orgActionEnum, description: "Organization management action to run." },
  operation: { type: "string", description: "Alias for manage_action." },
};

const organizationActions: CapabilityActionSpec[] = [
  fromLegacyTool({
    id: "organization.chart",
    action: "chart",
    legacyName: "organization_chart",
    description: "Read the private organization hierarchy, internal project flow maps, seats, and live target status.",
    properties: propsOf("organization_chart"),
    required: reqOf("organization_chart"),
  }),
  fromLegacyTool({
    id: "organization.manage",
    action: "manage",
    legacyName: "organization_manage",
    description:
      "Create, update, delete, or regroup organization units and seats, or edit internal project flows. Pass the management action in manage_action or operation and the current expected revision.",
    properties: organizationManageProps,
    required: ["expected_revision"],
    mapArgs: (args) => {
      const out = stripV3ControlArgs(args);
      const manageAction = pickStr(args, "manage_action", "operation");
      delete out.manage_action;
      delete out.operation;
      if (!manageAction) {
        throw new V3ActionError("MISSING_ARGUMENT", "organization.manage needs { manage_action }", { protocolError: true });
      }
      out.action = manageAction;
      return out;
    },
  }),
];

export const V3_ORGANIZATION_TOOL: CapabilityTool = defineV3Tool({
  name: "mso_organization",
  title: "Organization",
  description:
    "Read and manage the private MSO organization hierarchy. Inspect units, reporting seats, internal project flow maps, and live target status, then create, update, delete, or regroup organization units and seats with optimistic revision checks. Manage accepts one management action and the current expected revision; graph content is never executed.",
  category: "organization",
  properties: unionProps(organizationActions),
  actions: organizationActions,
});

const forgeActions: CapabilityActionSpec[] = [
  fromLegacyTool({
    id: "forge.candidates",
    action: "candidates",
    legacyName: "tool_forge_candidates",
    description: "List this client's private Tool Forge candidates or inspect one exact candidate id with redacted payloads.",
    properties: propsOf("tool_forge_candidates"),
    required: reqOf("tool_forge_candidates"),
  }),
  fromLegacyTool({
    id: "forge.propose",
    action: "propose",
    legacyName: "tool_forge_propose",
    description: "Create an inert Tool Forge candidate from one verified learned workflow. Accepts project or its project_id alias.",
    properties: {
      ...propsOf("tool_forge_propose"),
      project_id: { type: "string", description: "Alias for project." },
    },
    required: reqOf("tool_forge_propose").filter((key) => key !== "project" && key !== "action"),
    mapArgs: (args) => {
      const out = stripV3ControlArgs(args);
      const project = pickStr(args, "project", "project_id");
      if (!project) {
        throw new V3ActionError("MISSING_ARGUMENT", "forge.propose needs { project }", { protocolError: true });
      }
      delete out.project_id;
      out.project = project;
      return out;
    },
  }),
  fromLegacyTool({
    id: "forge.evaluate",
    action: "evaluate",
    legacyName: "tool_forge_evaluate",
    description: "Evaluate one inert candidate against the current tool catalog and target state in the bounded sandbox.",
    properties: propsOf("tool_forge_evaluate"),
    required: reqOf("tool_forge_evaluate"),
  }),
  fromLegacyTool({
    id: "forge.promote",
    action: "promote",
    legacyName: "tool_forge_promote",
    description: "Explicitly promote one evaluated candidate using exact PROMOTE confirmation after rechecking drift.",
    risk: "destructive",
    properties: propsOf("tool_forge_promote"),
    required: reqOf("tool_forge_promote"),
  }),
];

export const V3_FORGE_TOOL: CapabilityTool = defineV3Tool({
  name: "mso_forge",
  title: "Tool Forge",
  description:
    "Create, inspect, evaluate, and explicitly promote Tool Forge candidates into reviewed projects. Candidates stay inert until evaluation passes. Proposal requires a verified learned workflow, evaluation runs in the bounded sandbox, and promotion requires exact confirmation while rechecking for drift and never overwriting existing artifacts.",
  category: "forge",
  properties: unionProps(forgeActions),
  actions: forgeActions,
});
