import { defineV3Tool } from "@/lib/capabilities/registry";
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

function projectArgs(args: Record<string, unknown>): Record<string, unknown> {
  const out = stripV3ControlArgs(args);
  const project = pickStr(args, "project", "project_id");
  delete out.project_id;
  if (project !== undefined) out.project = project;
  return out;
}

function projectAction(id: string, action: string, legacyName: string, description: string) {
  const required = reqOf(legacyName).filter((key) => key !== "project" && key !== "action");
  return fromLegacyTool({
    id,
    action,
    legacyName,
    description,
    properties: { ...propsOf(legacyName), project_id: PROJECT_ID },
    ...(required.length ? { required } : {}),
    mapArgs: projectArgs,
  });
}

const memoryActions: CapabilityActionSpec[] = [
  fromLegacyTool({
    id: "memory.agent.read",
    action: "agent.read",
    legacyName: "agent_memory_read",
    description: "Read this client's resolved persistent USER.md and MEMORY.md compatibility view.",
    properties: {},
  }),
  fromLegacyTool({
    id: "memory.agent.search",
    action: "agent.search",
    legacyName: "agent_memory_search",
    description: "Search typed persistent agent memory claims with provenance, validity, and history options.",
    properties: propsOf("agent_memory_search"),
  }),
  fromLegacyTool({
    id: "memory.agent.remember",
    action: "agent.remember",
    legacyName: "agent_memory_remember",
    description: "Persist one typed agent memory claim with replace or parallel claim mode.",
    properties: propsOf("agent_memory_remember"),
    required: reqOf("agent_memory_remember"),
  }),
  fromLegacyTool({
    id: "memory.agent.forget",
    action: "agent.forget",
    legacyName: "agent_memory_forget",
    description: "Remove one keyed entry from this client's USER.md or MEMORY.md.",
    properties: propsOf("agent_memory_forget"),
    required: reqOf("agent_memory_forget"),
  }),
  projectAction(
    "memory.project.search",
    "project.search",
    "project_memory_search",
    "Search, relate, or list a timeline of compact repo-local project memory.",
  ),
  projectAction(
    "memory.project.upsert",
    "project.upsert",
    "project_memory_upsert",
    "Create or update one compact repo-local project memory record with redacted content.",
  ),
  projectAction(
    "memory.knowledge.get",
    "knowledge.get",
    "project_knowledge_get",
    "Read one project's always-on MSO knowledge file.",
  ),
  projectAction(
    "memory.knowledge.set",
    "knowledge.set",
    "project_knowledge_set",
    "Replace one project's knowledge file using optional expected SHA-256 compare and swap.",
  ),
];

export const V3_MEMORY_TOOL: CapabilityTool = defineV3Tool({
  name: "mso_memory",
  title: "Memory and Knowledge",
  category: "memory",
  description:
    "Read, search, remember, and forget persistent agent memory across USER.md and MEMORY.md, plus search and upsert " +
    "repo-local project memory and read or replace one project's always-on knowledge file. Each action keeps explicit " +
    "scope boundaries, project validation, secret redaction, and provenance metadata so claims stay inspectable and bounded.",
  properties: unionProps(memoryActions),
  actions: memoryActions,
});
