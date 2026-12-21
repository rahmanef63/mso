import { ApiError } from "../host-api.ts";

/** A folder routed to a credential owner, optionally pinned to named connections per provider. */
export type IntegrationFolderBinding = { path: string; user: string; connections: Record<string, string> };
/** A named variable that points at one connection. Metadata only, never a secret. */
export type IntegrationVariable = { provider: string; user: string; connection: string };

const invalid = () => new ApiError("The MSO integrations response is invalid.", 502);
const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const isNonEmpty = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
const isStringMap = (v: unknown): v is Record<string, string> => isRecord(v) && Object.values(v).every(isNonEmpty);

/** Only explicit, matching project links can select a folder without a user choice. */
export function demoScope(bindings: IntegrationFolderBinding[], owner: string | null, cwd: string | null) {
  const folders = bindings.filter((binding) => binding.user === owner);
  return { folders, selected: folders.find((binding) => binding.path === cwd)?.path ?? "" };
}

/** The host merges pins on same-owner updates. An empty selection never removes a pin. */
export function preservesPins(bindings: IntegrationFolderBinding[], owner: string, path: string) {
  return bindings.some((b) => b.path === path.trim() && b.user === owner && Object.keys(b.connections).length > 0);
}

/** Older hosts send no bindings; anything else that is not the documented shape is refused. */
export function validateBindings(value: unknown): IntegrationFolderBinding[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw invalid();
  return value.map((item) => {
    if (!isRecord(item) || !isNonEmpty(item.path) || !isNonEmpty(item.user) || !isStringMap(item.connections)) {
      throw invalid();
    }
    return { path: item.path, user: item.user, connections: { ...item.connections } };
  });
}

export function validateVariables(
  value: unknown, canonicalProvider: (provider: string) => string,
): Record<string, IntegrationVariable> {
  if (value === undefined || value === null) return {};
  if (!isRecord(value)) throw invalid();
  const out: Record<string, IntegrationVariable> = {};
  for (const [key, item] of Object.entries(value)) {
    if (!isRecord(item) || !isNonEmpty(item.provider) || !isNonEmpty(item.user) || !isNonEmpty(item.connection)) {
      throw invalid();
    }
    out[key] = { provider: canonicalProvider(item.provider), user: item.user, connection: item.connection };
  }
  return out;
}
