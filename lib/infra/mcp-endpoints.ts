import { IntegrationError } from "./identity";
import { normalizeMcpEndpoint } from "./mcp-policy";

/** Providers whose connection is an MCP server that MSO calls itself. */
export const MCP_PROVIDER_IDS = ["mcp", "elevenlabs-mcp", "openai-mcp"] as const;
export type McpProviderId = (typeof MCP_PROVIDER_IDS)[number];
export const isMcpProvider = (id: string): id is McpProviderId => (MCP_PROVIDER_IDS as readonly string[]).includes(id);

/** ElevenLabs keeps isolated data-residency workspaces on their own hosts. */
export const ELEVENLABS_REGIONS: Record<string, string> = {
  global: "https://api.elevenlabs.io/v1/mcp",
  eu: "https://api.eu.residency.elevenlabs.io/v1/mcp",
  in: "https://api.in.residency.elevenlabs.io/v1/mcp",
  sg: "https://api.sg.residency.elevenlabs.io/v1/mcp",
};
/** OpenAI's public, read-only documentation server. OpenAI hosts no account MCP server at this address. */
export const OPENAI_DOCS_MCP = "https://developers.openai.com/mcp";

/** The one address a connection may reach. A vendor's address is reviewed here, never typed by a user. */
export function mcpEndpoint(provider: string, values: Record<string, string>): string {
  if (provider === "openai-mcp") return OPENAI_DOCS_MCP;
  if (provider === "elevenlabs-mcp") {
    const region = values.region || "global";
    if (!Object.hasOwn(ELEVENLABS_REGIONS, region)) throw new IntegrationError("invalid_mcp_region");
    return ELEVENLABS_REGIONS[region];
  }
  if (!values.endpoint) throw new IntegrationError("required_fields_missing");
  return normalizeMcpEndpoint(values.endpoint);
}
