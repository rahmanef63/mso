import type { AdditionalProvider } from "./provider-definition-types";

const ALLOWED_TOOLS = { key: "allowedTools", label: "Allowed tools", secret: false, required: false, description: "Optional exact comma-separated MCP tool names. Blank permits every tool the server offers this connection." } as const;

/** Services MSO reaches through a user-supplied address, and vendor MCP servers with a reviewed one. */
export const CUSTOM_PROVIDERS = {
  "custom-api": {
    id: "custom-api", title: "Custom API", feature: false,
    description: "Call any public HTTPS JSON API with a stored key. MSO keeps every request on the saved address and never shows the key.",
    fields: [
      { key: "baseUrl", label: "Base URL", secret: false, required: true, placeholder: "https://api.example.com/v1", description: "Public HTTPS address. Requests stay on this host and below this path." },
      { key: "apiKey", label: "API key", secret: true, required: true, description: "Key or token issued by this API. Prefer one with the least access." },
      { key: "headerName", label: "Key header", secret: false, required: false, placeholder: "Authorization", description: "Header that carries the key, such as xi-api-key or X-Api-Key. Blank uses Authorization." },
      { key: "scheme", label: "Key scheme", secret: false, required: false, placeholder: "Bearer", description: "Bearer, Token or none. Blank uses Bearer with Authorization and none with any other header." },
      { key: "allowedMethods", label: "Allowed methods", secret: false, required: false, placeholder: "GET", description: "Comma-separated HTTP methods this connection may send. Blank allows GET only." },
      { key: "testPath", label: "Test path", secret: false, required: false, placeholder: "/me", description: "Optional path for a GET request that proves the key works. Without it the connection is saved unverified." },
    ],
  },
  "elevenlabs-mcp": {
    id: "elevenlabs-mcp", title: "ElevenLabs MCP", feature: false,
    description: "ElevenLabs' hosted MCP server. You sign in to ElevenLabs; there is no API key to copy.",
    fields: [
      { key: "region", label: "Data region", secret: false, required: false, placeholder: "global", description: "global, eu, in or sg. Choose a region only if your workspace has isolated data residency." },
      ALLOWED_TOOLS,
    ],
  },
  "openai-mcp": {
    id: "openai-mcp", title: "OpenAI Docs MCP", feature: false,
    description: "OpenAI's public MCP server for its developer documentation. It needs no key and cannot reach your OpenAI account.",
    fields: [ALLOWED_TOOLS],
  },
} as const satisfies Record<string, AdditionalProvider>;

export const CUSTOM_GUIDANCE = {
  "custom-api": { url: "https://www.rfc-editor.org/rfc/rfc9110", reference: "https://www.rfc-editor.org/rfc/rfc9110", steps: ["Create a key in the API's own console with the least access this connection needs.", "Enter the base URL and key only in this private form.", "Set the key header and scheme from the API's documentation. ElevenLabs, for example, uses the header xi-api-key with no scheme.", "Allow POST, PUT, PATCH or DELETE only if this connection must change data.", "Add a test path so MSO can prove the key works before it saves."] },
  "elevenlabs-mcp": { url: "https://elevenlabs.io/docs/agents-platform/operate/hosted-mcp", reference: "https://elevenlabs.io/docs/agents-platform/operate/hosted-mcp", steps: ["Save this form. Every field is optional.", "Choose Sign in on the connection and approve access on ElevenLabs.", "Return to MSO and verify the connection. Tools that generate audio spend the credits of the account you signed in with.", "Sign-in needs this MSO to have a public HTTPS address that ElevenLabs can read."] },
  "openai-mcp": { url: "https://developers.openai.com/learn/docs-mcp", reference: "https://developers.openai.com/learn/docs-mcp", steps: ["Save this form. The tool list is optional and no key is needed.", "MSO checks the server's tool list before it saves.", "To use OpenAI models, add your OpenAI key under AI Providers instead."] },
} as const satisfies Record<keyof typeof CUSTOM_PROVIDERS, { url: string; reference: string; steps: readonly string[] }>;

const MCP_SPEC = "https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization";
/** The access-token method keeps its own guidance in the main registry. */
export const CUSTOM_MCP_GUIDANCE = {
  oauth2: { url: MCP_SPEC, reference: MCP_SPEC, steps: ["Enter the exact MCP URL and save.", "Choose Sign in on the connection. MSO reads the server's own OAuth details and opens its sign-in page.", "Approve access in the new tab, then return and verify the connection.", "Sign-in needs this MSO to have a public HTTPS address, and a server that accepts client metadata documents or open client registration."] },
  none: { url: MCP_SPEC, reference: MCP_SPEC, steps: ["Use this only for a server that is open to everyone.", "Enter the exact MCP URL. MSO checks its tool list before it saves.", "Set an exact tool allowlist if you need only some of its tools."] },
};
