import { defineV3Tool } from "@/lib/capabilities/registry";
import type { CapabilityTool } from "@/lib/capabilities/tool";
import type { CapabilityActionSpec } from "@/lib/capabilities/v3-types";
import { fromLegacyTool, requireLegacyTool } from "./legacy-delegate";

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

function legacyAction(
  id: string,
  action: string,
  legacyName: string,
  description: string,
  options: { hiddenInDefault?: boolean } = {},
): CapabilityActionSpec {
  return fromLegacyTool({
    id,
    action,
    legacyName,
    description,
    properties: propsOf(legacyName),
    required: reqOf(legacyName),
    ...options,
  });
}

const skillActions: CapabilityActionSpec[] = [
  legacyAction(
    "skill.list",
    "list",
    "skills_list",
    "List every global and per-project SKILL.md catalog entry with exact id, trust, source, and continuation cursor.",
  ),
  legacyAction(
    "skill.search",
    "search",
    "skills_search",
    "Semantically search trusted SKILL.md files, the live MCP tool catalog, and learned successful workflows.",
  ),
  legacyAction(
    "skill.read",
    "read",
    "skills_read",
    "Read one reviewed skill's SKILL.md by exact catalog id, refusing ambiguous names and withholding untrusted instructions.",
  ),
];

export const V3_SKILL_TOOL: CapabilityTool = defineV3Tool({
  name: "mso_skill",
  title: "Skills",
  description:
    "Discover and read SKILL.md guidance available to MSO. List global and per-project skill roots with exact catalog ids, search trusted skills and learned workflows semantically, and read one reviewed skill by exact id. Untrusted skills return metadata only. Use list before read when an id is ambiguous.",
  category: "skill",
  properties: unionProps(skillActions),
  actions: skillActions,
});

const uiActions: CapabilityActionSpec[] = [
  legacyAction(
    "ui.render_list",
    "render_list",
    "render_mso_list",
    "Render a compact searchable MCP App list or grid from already-fetched MSO data.",
  ),
  legacyAction(
    "ui.render_block",
    "render_block",
    "render_mso_block",
    "Render a compact validation, action, or CRUD block whose buttons only send user-approved follow-up prompts.",
  ),
  legacyAction(
    "ui.render_page",
    "render_page",
    "render_mso_page",
    "Render the full secure MSO Page for native operator routes or reviewed registry-backed app handoff.",
  ),
  legacyAction(
    "ui.render_surface",
    "render_surface",
    "render_mso_surface",
    "Compatibility-only page bridge for older cached MSO Surface widgets. Prefer render_page for new calls.",
    { hiddenInDefault: true },
  ),
  legacyAction(
    "ui.surface_apps",
    "surface_apps",
    "mso_surface_apps_list",
    "List the server-owned catalog of reviewed apps available from the MSO Page.",
  ),
  legacyAction(
    "ui.native_probe",
    "native_probe",
    "mso_native_ui_probe",
    "Mount one minimal static MCP App diagnostic resource to test host-side native UI binding.",
  ),
];

export const V3_UI_TOOL: CapabilityTool = defineV3Tool({
  name: "mso_ui",
  title: "UI Resources",
  description:
    "Render compact MSO interface resources for lists, structured blocks, pages, and diagnostics. Present already-fetched data without executing mutations. Buttons only send follow-up prompts to the user. Use render_page for native routes and reviewed apps; render_surface exists only for older cached widgets. This capability only reads and never accepts raw HTML.",
  category: "ui",
  properties: unionProps(uiActions),
  actions: uiActions,
});
