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
    view: "connections",
    user: row.user,
    provider: canonicalProviderId(row.provider),
    connection: row.id,
  };
  return { tool: "integration_query", args, call: formatPointerCall("integration_query", args), note: CREDENTIAL_READ_NOTE };
}

/** Setup call for one named connection: the owner-only form route. */
export function setupPointer(row: ConnectionKey): McpPointer {
  const args: Record<string, string> = {
    user: row.user,
    provider: canonicalProviderId(row.provider),
    connection: row.id,
  };
  return { tool: "integration_setup_open", args, call: formatPointerCall("integration_setup_open", args), note: CREDENTIAL_SETUP_NOTE };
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
