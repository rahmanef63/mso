import { isCredentialHeader } from "./credential-header";
import { CUSTOM_API_PROVIDER, normalizeCustomApi } from "./custom-api-config";
import { ELEVENLABS_REGIONS, isMcpProvider } from "./mcp-endpoints";
import { normalizeMcpEndpoint, parseMcpToolAllowlist } from "./mcp-policy";

/** Checks and tidies the settings of the MCP and custom API providers, in place. */
export function normalizeCustomValues(provider: string, out: Record<string, string>): void {
  if (provider === CUSTOM_API_PROVIDER) normalizeCustomApi(out);
  if (!isMcpProvider(provider)) return;
  if (out.endpoint) out.endpoint = normalizeMcpEndpoint(out.endpoint);
  if (out.accessToken && (out.accessToken.length < 16 || /\s/.test(out.accessToken))) throw new Error("MCP token must be an opaque single-line value");
  if (out.headerName && !isCredentialHeader(out.headerName)) throw new Error("That header name cannot carry a credential");
  if (out.region) {
    out.region = out.region.toLowerCase();
    if (!Object.hasOwn(ELEVENLABS_REGIONS, out.region)) throw new Error("ElevenLabs region must be global, eu, in or sg");
  }
  parseMcpToolAllowlist(out.allowedTools);
}
