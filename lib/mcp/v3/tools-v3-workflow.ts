import { defineV3Tool } from "@/lib/capabilities/registry";
import { V3ActionError } from "@/lib/capabilities/response";
import type { CapabilityActionSpec } from "@/lib/capabilities/v3-types";
import type { CapabilityTool } from "@/lib/capabilities/tool";
import { fromLegacyTool, pickStr, requireLegacyTool, stripV3ControlArgs } from "./legacy-delegate";

const propsOf = (legacyName: string) => requireLegacyTool(legacyName).inputSchema.properties;
const reqOf = (legacyName: string) => requireLegacyTool(legacyName).inputSchema.required ?? [];
const PROJECT_ID = { type: "string", description: "Alias for project. Both project and project_id are accepted." };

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

function propsWithoutAction(legacyName: string): Record<string, unknown> {
  const out = { ...(propsOf(legacyName) as Record<string, unknown>) };
  delete out.action;
  return out;
}

function projectArgs(args: Record<string, unknown>): Record<string, unknown> {
  const out = stripV3ControlArgs(args);
  const project = pickStr(args, "project", "project_id");
  delete out.project_id;
  if (project !== undefined) out.project = project;
  return out;
}

const graphProps: Record<string, unknown> = {
  ...propsWithoutAction("workflow_graph"),
  graph_action: {
    type: "string",
    minLength: 1,
    maxLength: 32,
    description: "Graph operation: list, get, create, update, delete, run, status, runs, stop, retry, versions, restore, clone, templates, catalog, variables, or data tables.",
  },
  operation: { type: "string", minLength: 1, maxLength: 32, description: "Alias for graph_action." },
};

function graphArgs(args: Record<string, unknown>): Record<string, unknown> {
  const out = stripV3ControlArgs(args);
  const graphAction = pickStr(args, "graph_action", "operation");
  delete out.graph_action;
  delete out.operation;
  if (!graphAction) {
    throw new V3ActionError("MISSING_ARGUMENT", "workflow.graph needs { graph_action }", { protocolError: true });
  }
  out.action = graphAction;
  return out;
}

const FLOW_MANAGE_ENUM = ["upsert", "delete"];
const flowManageProps: Record<string, unknown> = {
  ...propsWithoutAction("flow_manage"),
  manage_action: { type: "string", enum: FLOW_MANAGE_ENUM, description: "Management action to run." },
  operation: { type: "string", enum: FLOW_MANAGE_ENUM, description: "Alias for manage_action." },
};
const flowManageRequired = reqOf("flow_manage").filter((key) => key !== "action");

function flowManageArgs(args: Record<string, unknown>): Record<string, unknown> {
  const out = stripV3ControlArgs(args);
  const manageAction = pickStr(args, "manage_action", "operation");
  delete out.manage_action;
  delete out.operation;
  if (!manageAction) {
    throw new V3ActionError("MISSING_ARGUMENT", "workflow.flow.manage needs { manage_action }", { protocolError: true });
  }
  out.action = manageAction;
  return out;
}

const JEV_PROPS = propsWithoutAction("jev_action");
const jevArgs = (action: "propose" | "execute" | "metrics") =>
  (args: Record<string, unknown>): Record<string, unknown> => ({ ...stripV3ControlArgs(args), action });

const workflowStartRequired = reqOf("workflow_start").filter((key) => key !== "project" && key !== "action");

const workflowActions: CapabilityActionSpec[] = [
  fromLegacyTool({
    id: "workflow.start",
    action: "start",
    legacyName: "workflow_start",
    description: "Start one workflow: resolve project context, search reusable memory, and return workflow_id.",
    properties: { ...propsOf("workflow_start"), project_id: PROJECT_ID },
    ...(workflowStartRequired.length ? { required: workflowStartRequired } : {}),
    mapArgs: projectArgs,
  }),
  fromLegacyTool({
    id: "workflow.finish",
    action: "finish",
    legacyName: "workflow_finish",
    description: "Finish one verified workflow and persist redacted evidence, memory, and recipe metadata.",
    properties: propsOf("workflow_finish"),
    required: reqOf("workflow_finish"),
  }),
  fromLegacyTool({
    id: "workflow.cancel",
    action: "cancel",
    legacyName: "workflow_cancel",
    description: "Cancel one exact active workflow without saving a learned recipe.",
    properties: propsOf("workflow_cancel"),
    required: reqOf("workflow_cancel"),
  }),
  fromLegacyTool({
    id: "workflow.graph",
    action: "graph",
    legacyName: "workflow_graph",
    description: "Manage private workflow graphs: CRUD, run, status, history, templates, variables, and data tables.",
    properties: graphProps,
    mapArgs: graphArgs,
  }),
  fromLegacyTool({
    id: "workflow.status",
    action: "status",
    legacyName: "workflow_status",
    description: "Read one redacted live workflow status snapshot for app and explicit probe calls.",
    properties: propsOf("workflow_status"),
    hiddenInDefault: true,
  }),
  fromLegacyTool({
    id: "workflow.flow.catalog",
    action: "flow.catalog",
    legacyName: "flow_catalog",
    description: "Discover project automation flows, schemas, and ordered steps before flow.run.",
    properties: propsOf("flow_catalog"),
    required: reqOf("flow_catalog"),
  }),
  fromLegacyTool({
    id: "workflow.flow.run",
    action: "flow.run",
    legacyName: "flow_run",
    description: "Run one inspected project flow with exact input and idempotency key.",
    properties: propsOf("flow_run"),
    required: reqOf("flow_run"),
  }),
  fromLegacyTool({
    id: "workflow.flow.manage",
    action: "flow.manage",
    legacyName: "flow_manage",
    description: "Create, update, or delete one project flow using the flow_catalog revision.",
    properties: flowManageProps,
    required: flowManageRequired,
    mapArgs: flowManageArgs,
  }),
  fromLegacyTool({
    id: "workflow.flow.status",
    action: "flow.status",
    legacyName: "flow_status",
    description: "Read this principal's flow receipt, optionally waiting briefly for step results.",
    properties: propsOf("flow_status"),
    required: reqOf("flow_status"),
  }),
  fromLegacyTool({
    id: "workflow.pipeline.read",
    action: "pipeline.read",
    legacyName: "read_pipeline",
    description: "Batch bounded read-only MSO tool calls and filter, project, sort, or aggregate results.",
    properties: propsOf("read_pipeline"),
    required: reqOf("read_pipeline"),
  }),
  fromLegacyTool({
    id: "workflow.jev.propose",
    action: "jev.propose",
    legacyName: "jev_action",
    description: "Score bounded host-generated action candidates with JEV without executing them.",
    properties: { state: JEV_PROPS.state, candidates: JEV_PROPS.candidates },
    mapArgs: jevArgs("propose"),
  }),
  fromLegacyTool({
    id: "workflow.jev.execute",
    action: "jev.execute",
    legacyName: "jev_action",
    description: "Execute a previously selected safe read action through MSO capability runtime.",
    properties: { proposal_id: JEV_PROPS.proposal_id, action_id: JEV_PROPS.action_id },
    required: ["proposal_id", "action_id"],
    claimLegacyAlias: false,
    mapArgs: jevArgs("execute"),
  }),
  fromLegacyTool({
    id: "workflow.jev.metrics",
    action: "jev.metrics",
    legacyName: "jev_action",
    description: "Inspect JEV decision definitions, telemetry windows, and calibration data.",
    properties: {},
    claimLegacyAlias: false,
    mapArgs: jevArgs("metrics"),
  }),
];

export const V3_WORKFLOW_TOOL: CapabilityTool = defineV3Tool({
  name: "mso_workflow",
  title: "Workflows and Automation",
  category: "workflow",
  description:
    "Start, finish, cancel, inspect, and automate one verified MSO workflow and its private flow, graph, pipeline, and " +
    "JEV decision actions. Carry the exact workflow_id across steps, batch bounded read-only calls through read_pipeline, " +
    "and score or execute only safe reads through JEV. Every action preserves ownership, evidence, scope, and lifecycle boundaries.",
  properties: unionProps(workflowActions),
  actions: workflowActions,
});
