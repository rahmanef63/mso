export type McpCatalogMode = "v3" | "legacy";

export function mcpCatalogMode(): McpCatalogMode {
  return process.env.MSO_MCP_CATALOG_MODE?.trim().toLowerCase() === "legacy" ? "legacy" : "v3";
}

export function legacyCallsAllowed(): boolean {
  return process.env.MSO_MCP_ALLOW_LEGACY_CALLS?.trim() !== "0";
}
