import { ApiError } from "../host-api.ts";
import { isRecord } from "./settings-request.ts";
import type {
  A2AAgentRow,
  A2AAuditRow,
  A2ACredentialRow,
  A2AInboundConfig,
  A2AInboundTokenRow,
  A2ASettingsState,
  A2ATaskRow,
} from "./settings-a2a-types.ts";

// Response validation for /api/v1/a2a?action=state. Every collection is projected
// onto the fields the Settings panel renders, so a backend addition cannot reach
// the DOM and a raw secret field (secretHash) can never be re-emitted.

const INVALID = "The A2A settings response is invalid.";
const SCOPES = new Set(["read", "write", "exec"]);
const KINDS = new Set(["api-key", "bearer", "oauth2"]);

export const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

function nullableStr(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

function parseInbound(raw: unknown): A2AInboundConfig {
  if (!isRecord(raw)) throw new ApiError(INVALID, 502);
  if (typeof raw.enabled !== "boolean") throw new ApiError(INVALID, 502);
  return {
    enabled: raw.enabled,
    origin: nullableStr(raw.origin),
    cardUrl: nullableStr(raw.cardUrl),
    protocolUrl: nullableStr(raw.protocolUrl),
    ...(str(raw.reason) ? { reason: str(raw.reason) } : {}),
  };
}

function parseAgents(raw: unknown): A2AAgentRow[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new ApiError(INVALID, 502);
  return raw.flatMap((row): A2AAgentRow[] => {
    if (!isRecord(row) || typeof row.id !== "string" || typeof row.alias !== "string") return [];
    const card = isRecord(row.card) ? row.card : {};
    return [{
      id: row.id,
      alias: row.alias,
      cardName: str(card.name) ?? row.alias,
      cardVersion: str(card.version) ?? "",
      cardUrl: str(row.cardUrl) ?? "",
      requiresAuthentication: card.requiresAuthentication === true,
      securitySchemeNames: Array.isArray(card.securitySchemeNames)
        ? card.securitySchemeNames.filter((n): n is string => typeof n === "string")
        : [],
      capabilities: isRecord(card.capabilities)
        ? Object.entries(card.capabilities).reduce<Record<string, boolean>>((acc, [key, value]) => {
            if (typeof value === "boolean") acc[key] = value;
            return acc;
          }, {})
        : {},
      ...(str(row.credentialProfileId) ? { credentialProfileId: str(row.credentialProfileId) } : {}),
    }];
  });
}

function parseCredentials(raw: unknown): A2ACredentialRow[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new ApiError(INVALID, 502);
  return raw.flatMap((row): A2ACredentialRow[] => {
    if (!isRecord(row) || typeof row.id !== "string" || typeof row.agentId !== "string") return [];
    if (typeof row.kind !== "string" || !KINDS.has(row.kind)) return [];
    return [{
      id: row.id,
      agentId: row.agentId,
      label: str(row.label) ?? row.id,
      kind: row.kind as A2ACredentialRow["kind"],
      ...(str(row.schemeName) ? { schemeName: str(row.schemeName) } : {}),
      ...(str(row.headerName) ? { headerName: str(row.headerName) } : {}),
      ...(str(row.expiresAt) ? { expiresAt: str(row.expiresAt) } : {}),
    }];
  });
}

function parseScope(raw: unknown): "read" | "write" | "exec" {
  return typeof raw === "string" && SCOPES.has(raw) ? (raw as "read" | "write" | "exec") : "read";
}

export function parseInboundTokenRow(raw: unknown): A2AInboundTokenRow | null {
  if (!isRecord(raw) || typeof raw.id !== "string") return null;
  return {
    id: raw.id,
    label: str(raw.label) ?? raw.id,
    scope: parseScope(raw.scope),
    createdAt: str(raw.createdAt) ?? "",
  };
}

function parseInboundTokens(raw: unknown): A2AInboundTokenRow[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new ApiError(INVALID, 502);
  return raw.flatMap((row): A2AInboundTokenRow[] => {
    const parsed = parseInboundTokenRow(row);
    return parsed ? [parsed] : [];
  });
}

function parseTasks(raw: unknown): A2ATaskRow[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new ApiError(INVALID, 502);
  return raw.flatMap((row): A2ATaskRow[] => {
    if (!isRecord(row) || typeof row.id !== "string") return [];
    const status = isRecord(row.status) ? row.status : {};
    return [{
      id: row.id,
      principal: str(row.principal) ?? "",
      scope: typeof row.scope === "string" ? row.scope : "",
      active: row.active === true,
      // A task id in the list is a task; a missing status is a store inconsistency,
      // not a reason to drop the row from the owner's view.
      state: str(status.state) ?? "unknown",
      updatedAt: str(row.updatedAt) ?? "",
    }];
  });
}

function parseActivity(raw: unknown): A2AAuditRow[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new ApiError(INVALID, 502);
  return raw.flatMap((row): A2AAuditRow[] => {
    if (!isRecord(row)) return [];
    return [{
      ...(str(row.ts) ? { ts: str(row.ts) } : {}),
      ...(str(row.action) ? { action: str(row.action) } : {}),
      ...(str(row.actor) ? { actor: str(row.actor) } : {}),
      ...(str(row.target) ? { target: str(row.target) } : {}),
      ...(typeof row.ok === "boolean" ? { ok: row.ok } : {}),
      ...(str(row.detail) ? { detail: str(row.detail) } : {}),
    }];
  });
}

export function parseA2AState(raw: unknown): A2ASettingsState {
  if (!isRecord(raw)) throw new ApiError(INVALID, 502);
  return {
    inbound: parseInbound(raw.inbound),
    agents: parseAgents(raw.agents),
    credentials: parseCredentials(raw.credentials),
    inboundTokens: parseInboundTokens(raw.inboundTokens),
    tasks: parseTasks(raw.tasks),
    activity: parseActivity(raw.activity),
  };
}
