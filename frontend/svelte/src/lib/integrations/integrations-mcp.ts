/**
 * MCP pointers for the integrations console.
 *
 * The console has to answer one operator question: "if an agent needs this
 * credential, which MCP call does it make?" MSO never returns secret values over
 * MCP, so the pointer names the read call that returns presence and guidance, and
 * the setup call that opens the owner-only form where the value is typed.
 */
import { canonicalProviderId, type IntegrationConnectionSummary } from "./integrations-api.ts";

export type McpPointer = {
  tool: string;
  args: Record<string, string>;
  call: string;
  note: string;
};

export const CREDENTIAL_READ_NOTE =
  "MSO never returns secret values over MCP. This call reports presence, state and field guidance only.";
export const CREDENTIAL_SETUP_NOTE =
  "Opens the owner-only setup form. The value is typed there and never appears in chat or tool arguments.";

type ConnectionKey = Pick<IntegrationConnectionSummary, "user" | "provider" | "id">;

/** Format a tool call the way an agent would write it. */
export function formatPointerCall(tool: string, args: Record<string, string>): string {
  const pairs = Object.entries(args).map(([key, value]) => `${key}: "${value}"`);
  return `${tool}({ ${pairs.join(", ")} })`;
}

/** Read call for one named connection: presence, state, missing fields, guidance. */
export function credentialPointer(row: ConnectionKey): McpPointer {
  const args: Record<string, string> = {
    action: "query",
    view: "connections",
    user: row.user,
    provider: canonicalProviderId(row.provider),
    connection: row.id,
  };
  return { tool: "mso_integration", args, call: formatPointerCall("mso_integration", args), note: CREDENTIAL_READ_NOTE };
}

/** Setup call for one named connection: the owner-only form route. */
export function setupPointer(row: ConnectionKey): McpPointer {
  const args: Record<string, string> = {
    action: "setup_open",
    user: row.user,
    provider: canonicalProviderId(row.provider),
    connection: row.id,
  };
  return { tool: "mso_integration", args, call: formatPointerCall("mso_integration", args), note: CREDENTIAL_SETUP_NOTE };
}

/** Every connection for a provider, as pointers an agent can act on. */
export function pointersForProvider(rows: ConnectionKey[]): { connection: string; user: string; read: McpPointer; setup: McpPointer }[] {
  return rows.map((row) => ({
    connection: row.id,
    user: row.user,
    read: credentialPointer(row),
    setup: setupPointer(row),
  }));
}

export type McpShowcaseRow = {
  key: string;
  badge: string;
  summary: string;
  call: string;
  note: string;
};

export function providerQueryPointer(providerId: string, owner?: string | null): McpPointer {
  const args: Record<string, string> = {
    action: "query",
    view: "connections",
    ...(owner && owner.trim() ? { user: owner.trim() } : {}),
    provider: canonicalProviderId(providerId),
  };
  return {
    tool: "mso_integration",
    args,
    call: formatPointerCall("mso_integration", args),
    note: CREDENTIAL_READ_NOTE,
  };
}

export function providerCatalogPointer(providerId: string): McpPointer {
  const args: Record<string, string> = {
    action: "query",
    view: "catalog",
    provider: canonicalProviderId(providerId),
  };
  return {
    tool: "mso_integration",
    args,
    call: formatPointerCall("mso_integration", args),
    note: "Returns supported sources, auth methods and non-secret field schema for this provider.",
  };
}

export function providerMcpShowcaseRows(
  providerId: string,
  owner: string | null | undefined,
  connections: Pick<IntegrationConnectionSummary, "user" | "provider" | "id" | "label">[],
): McpShowcaseRow[] {
  const canonical = canonicalProviderId(providerId);
  const first = connections[0];
  if (first) {
    const read = credentialPointer(first);
    const setup = setupPointer(first);
    const list = providerQueryPointer(canonical, first.user || owner);
    return [
      { key: `${first.user}:${first.id}:read`, badge: "Read status", summary: `Check connection ${first.id} presence and health`, call: read.call, note: read.note },
      { key: `${first.user}:${first.id}:setup`, badge: "Open setup", summary: `Open owner-only credential form for ${first.id}`, call: setup.call, note: setup.note },
      { key: `${canonical}:list`, badge: "List connections", summary: `List all ${canonical} connections for ${first.user || owner || "default"}`, call: list.call, note: list.note },
    ];
  }
  const list = providerQueryPointer(canonical, owner);
  const schema = providerCatalogPointer(canonical);
  return [
    { key: `${canonical}:list`, badge: "Check status", summary: `Inspect ${canonical} connections for ${owner || "default"}`, call: list.call, note: list.note },
    { key: `${canonical}:catalog`, badge: "Provider schema", summary: `Inspect supported auth methods and fields for ${canonical}`, call: schema.call, note: schema.note },
  ];
}
