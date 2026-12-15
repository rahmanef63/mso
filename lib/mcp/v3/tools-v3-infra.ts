import { defineV3Tool } from "@/lib/capabilities/registry";
import { V3ActionError } from "@/lib/capabilities/response";
import type { CapabilityTool } from "@/lib/capabilities/tool";
import type { CapabilityActionSpec } from "@/lib/capabilities/v3-types";
import { INFRA_PROVIDER_IDS } from "@/lib/infra";
import { fromLegacyTool, pickStr, requireLegacyTool, stripV3ControlArgs } from "./legacy-delegate";

const propsOf = (legacyName: string) => requireLegacyTool(legacyName).inputSchema.properties;
const reqOf = (legacyName: string) => requireLegacyTool(legacyName).inputSchema.required ?? [];
const providerSchema = { type: "string", enum: [...INFRA_PROVIDER_IDS] };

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

const infraActions: CapabilityActionSpec[] = [
  fromLegacyTool({
    id: "infra.providers",
    action: "providers",
    legacyName: "infra_providers_list",
    description: "List native infrastructure providers with masked configuration state and missing fields. Raw credentials are never returned.",
    properties: propsOf("infra_providers_list"),
    required: reqOf("infra_providers_list"),
  }),
  fromLegacyTool({
    id: "infra.doctor",
    action: "doctor",
    legacyName: "infra_provider_doctor",
    description: "Live-check one configured provider against its real API. Tokens stay in private state; pass id or the provider alias.",
    properties: { ...propsOf("infra_provider_doctor"), provider: providerSchema },
    mapArgs: (args) => {
      const out = stripV3ControlArgs(args);
      const id = pickStr(args, "id", "provider");
      if (!id) throw new V3ActionError("MISSING_ARGUMENT", "infra.doctor needs { id }", { protocolError: true });
      delete out.provider;
      out.id = id;
      return out;
    },
  }),
  fromLegacyTool({
    id: "infra.dokploy.projects",
    action: "dokploy.projects",
    legacyName: "dokploy_projects_list",
    description: "List projects from the configured Dokploy API. Credentials stay in the private provider store.",
    properties: propsOf("dokploy_projects_list"),
    required: reqOf("dokploy_projects_list"),
  }),
  fromLegacyTool({
    id: "infra.dokploy.apps",
    action: "dokploy.apps",
    legacyName: "dokploy_applications_list",
    description: "List Dokploy applications inside one exact project without returning environment values or credentials.",
    properties: { ...propsOf("dokploy_applications_list"), project_id: { type: "string", description: "Alias for projectId." } },
    mapArgs: (args) => {
      const out = stripV3ControlArgs(args);
      const projectId = pickStr(args, "projectId", "project_id");
      if (!projectId) throw new V3ActionError("MISSING_ARGUMENT", "infra.dokploy.apps needs { projectId }", { protocolError: true });
      delete out.project_id;
      out.projectId = projectId;
      return out;
    },
  }),
  fromLegacyTool({
    id: "infra.dokploy.project_ensure",
    action: "dokploy.project_ensure",
    legacyName: "dokploy_project_ensure",
    description: "Idempotently ensure a Dokploy project exists by exact name. Creates it only when absent.",
    properties: propsOf("dokploy_project_ensure"),
    required: reqOf("dokploy_project_ensure"),
  }),
  fromLegacyTool({
    id: "infra.dokploy.env_upsert",
    action: "dokploy.env_upsert",
    legacyName: "dokploy_application_public_env_upsert",
    description: "Idempotently set one public browser build variable and queue a redeploy only when changed. Secret or server-only variables are refused.",
    properties: propsOf("dokploy_application_public_env_upsert"),
    required: reqOf("dokploy_application_public_env_upsert"),
  }),
  fromLegacyTool({
    id: "infra.cloudflare.zones",
    action: "cloudflare.zones",
    legacyName: "cloudflare_zones_list",
    description: "List zones accessible to the configured Cloudflare token. Read-only and paginated with a hard cap.",
    properties: propsOf("cloudflare_zones_list"),
    required: reqOf("cloudflare_zones_list"),
  }),
  fromLegacyTool({
    id: "infra.cloudflare.dns_upsert",
    action: "cloudflare.dns_upsert",
    legacyName: "cloudflare_dns_upsert",
    description: "Create or patch exactly one Cloudflare DNS record. Never performs bulk writes, refuses conflicts, and defaults proxying off.",
    properties: propsOf("cloudflare_dns_upsert"),
    required: reqOf("cloudflare_dns_upsert"),
  }),
  fromLegacyTool({
    id: "infra.hostinger.dns_upsert",
    action: "hostinger.dns_upsert",
    legacyName: "hostinger_dns_upsert",
    description: "Idempotently replace one exact Hostinger DNS name and type RR-set. Unrelated zone records are never part of the payload.",
    properties: propsOf("hostinger_dns_upsert"),
    required: reqOf("hostinger_dns_upsert"),
  }),
];

export const V3_INFRA_TOOL: CapabilityTool = defineV3Tool({
  name: "mso_infra",
  title: "Infrastructure",
  description: "Manage MSO infrastructure providers through one capability: inspect masking-safe provider configuration, run a live provider doctor, list Dokploy projects and applications, ensure projects, upsert public build variables, list Cloudflare zones, and upsert Cloudflare or Hostinger DNS records. Credentials stay in private state and are never accepted in arguments or returned.",
  category: "infra",
  properties: unionProps(infraActions),
  actions: infraActions,
});
