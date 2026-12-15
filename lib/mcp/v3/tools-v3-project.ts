import { defineV3Tool } from "@/lib/capabilities/registry";
import { V3ActionError } from "@/lib/capabilities/response";
import type { CapabilityTool } from "@/lib/capabilities/tool";
import { fromLegacyTool, pickStr, requireLegacyTool, stripV3ControlArgs } from "./legacy-delegate";

const PROJECT_PROPERTIES = {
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

function legacyAction(id: string, action: string, legacyName: string, description: string) {
  return fromLegacyTool({
    id,
    action,
    legacyName,
    description,
    ...legacySchema(legacyName),
    mapArgs: projectArgs,
  });
}

export const V3_PROJECT_TOOL: CapabilityTool = defineV3Tool({
  name: "mso_project",
  title: "Projects",
  category: "project",
  description:
    "Operate on one validated MSO project across discovery, state, assets, scripts, and opt-in functions. " +
    "Resolve a project with action list first, then inspect capabilities, changes, or diffs. " +
    "Every call isolates one project by exact id, path, name, or alias and preserves project boundaries.",
  properties: PROJECT_PROPERTIES,
  actions: [
    legacyAction(
      "project.list",
      "list",
      "projects_list",
      "List projects across configured containers with scan progress and continuation cursor.",
    ),
    legacyAction(
      "project.get",
      "get",
      "project_get",
      "Read one project snapshot with Git, package, capability, database, integration, and knowledge state.",
    ),
    legacyAction(
      "project.search_candidates",
      "search_candidates",
      "project_candidate_search",
      "Search bounded path and content candidates for one exact project.",
    ),
    legacyAction(
      "project.capabilities",
      "capabilities",
      "project_capabilities",
      "Inspect one project's opt-in functions and public MCP server metadata without secrets.",
    ),
    legacyAction(
      "project.changes",
      "changes",
      "project_changes_list",
      "List bounded Git edit history for one project, newest first.",
    ),
    legacyAction(
      "project.diff",
      "diff",
      "project_diff",
      "Read a bounded unified Git diff for one project, working tree or commit.",
    ),
    legacyAction(
      "project.asset_attach",
      "asset_attach",
      "project_asset_attach",
      "Attach one owned session artifact into an exact project at a relative path.",
    ),
    legacyAction(
      "project.script_run",
      "script_run",
      "project_script_run",
      "Replay one validated repo-local automation script with read-only steps only.",
    ),
    legacyAction(
      "project.function_call",
      "function_call",
      "project_function_call",
      "Execute one opt-in project function declared in .mso/functions.json.",
    ),
  ],
});
