import { ApiError } from "../host-api.ts";
import { detectShellBridge, type ShellBridge } from "../shell-bridge.ts";
import { canonicalProviderId, validateIntegrationsSnapshot } from "./integrations-schema.ts";
import {
  isNonEmpty, isRecord, requestJson, statusMessage, validateCatalogField, type IntegrationCatalogField,
} from "./integrations-workspace-api.ts";

const SETUP_TOKEN = /^[A-Za-z0-9_-]{43}$/;

export type IntegrationSetupField = IntegrationCatalogField & { stored: boolean };
export type IntegrationSetupSchema = {
  provider: string; title: string; methodId: string; label: string; user: string; connection: string;
  source: string; authMethod: string; scope: string; expiresAt: number; remainingAttempts?: number; stored: string;
  fields: IntegrationSetupField[]; steps: string[];
};
export type IntegrationSetupGrant = { token: string; schema: IntegrationSetupSchema };

function setupAttempts(raw: unknown): number | undefined {
  return typeof raw === "number" && Number.isSafeInteger(raw) && raw >= 0 ? raw : undefined;
}

export class IntegrationSetupSaveError extends ApiError {
  readonly field?: string;
  readonly remainingAttempts?: number;
  readonly reopen: boolean;

  constructor(status: number, raw: unknown) {
    const data = isRecord(raw) ? raw : {};
    super(isNonEmpty(data.message) ? data.message.slice(0, 300) : statusMessage(status, "Secure setup save"), status);
    this.field = isNonEmpty(data.field) ? data.field : undefined;
    this.remainingAttempts = setupAttempts(data.remainingAttempts);
    this.reopen = status === 401 || status === 409 || data.error === "setup_attempts_exhausted" || this.remainingAttempts === 0;
  }
}

function validateSetupSchema(raw: unknown, provider: string): IntegrationSetupSchema {
  if (!isRecord(raw) || !isNonEmpty(raw.title) || !isNonEmpty(raw.method) || !Array.isArray(raw.fields)) {
    throw new ApiError("The MSO secure setup response is invalid.", 502);
  }
  const guidance = isRecord(raw.guidance) ? raw.guidance : null;
  const steps = guidance && Array.isArray(guidance.steps)
    ? guidance.steps.filter((step): step is string => typeof step === "string").slice(0, 8)
    : [];
  return {
    provider: canonicalProviderId(provider), title: raw.title, methodId: raw.method,
    label: isNonEmpty(raw.label) ? raw.label : provider,
    user: isNonEmpty(raw.user) ? raw.user : "",
    connection: isNonEmpty(raw.connection) ? raw.connection : "",
    source: typeof raw.source === "string" ? raw.source : "direct",
    authMethod: isNonEmpty(raw.authMethod) ? raw.authMethod : raw.method,
    scope: typeof raw.scope === "string" ? raw.scope : "",
    expiresAt: typeof raw.expiresAt === "number" ? raw.expiresAt : 0,
    remainingAttempts: setupAttempts(raw.remainingAttempts),
    stored: typeof raw.store === "string" ? raw.store : "",
    fields: raw.fields.map((field) => ({
      ...validateCatalogField(field),
      stored: isRecord(field) && field.stored === true,
    })),
    steps,
  };
}

/** Mint a one-time setup grant. The token never reaches a URL, a log or component state. */
export async function openIntegrationSetup(
  input: { provider: string; method: string; user: string; connection: string },
  signal: AbortSignal, fetcher = fetch, bridge: ShellBridge = detectShellBridge(),
): Promise<IntegrationSetupGrant> {
  const payload = await requestJson("/api/v1/infra/setup", {
    method: "POST", label: "Secure setup", timeoutMs: 30_000,
    body: { provider: input.provider, method: input.method, user: input.user, connection: input.connection },
  }, signal, fetcher, bridge);
  if (!isRecord(payload) || typeof payload.token !== "string" || !SETUP_TOKEN.test(payload.token)) {
    throw new ApiError("The MSO secure setup response is invalid.", 502);
  }
  return { token: payload.token, schema: validateSetupSchema(payload.setup, input.provider) };
}

export async function saveIntegrationSetup(
  token: string, values: Record<string, string>, signal: AbortSignal,
  fetcher = fetch, bridge: ShellBridge = detectShellBridge(),
): Promise<{ verified: boolean; provider: string }> {
  if (!SETUP_TOKEN.test(token)) throw new ApiError("The secure setup session is no longer valid. Reopen it.", 401);
  const trimmed = Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key, value.trim()]).filter(([, value]) => value),
  );
  if (Object.keys(trimmed).length === 0) throw new ApiError("Enter at least one credential value.", 400);
  const payload = await requestJson("/api/integrations/setup", {
    method: "POST", label: "Secure setup save", authToken: token, timeoutMs: 45_000,
    body: { action: "save", values: trimmed }, responseError: (status, data) => new IntegrationSetupSaveError(status, data),
  }, signal, fetcher, bridge);
  if (!isRecord(payload) || payload.ok !== true) throw new ApiError("The secure setup save response is invalid.", 502);
  return { verified: payload.verified === true, provider: canonicalProviderId(String(payload.provider ?? "")) };
}

const IDENTITY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export type CreateConnectionInput = {
  user: string; provider: string; connection: string; label: string; authMethod: string; makeDefault: boolean;
};

/** A named connection is the identity a credential is stored under. It must exist before
 *  the setup grant can target it, so creation is its own confirmed step. */
export async function createIntegrationConnection(
  input: CreateConnectionInput, signal: AbortSignal,
  fetcher = fetch, bridge: ShellBridge = detectShellBridge(),
): Promise<void> {
  for (const [field, value] of [["profile", input.user], ["connection", input.connection]] as const) {
    if (!IDENTITY.test(value)) throw new ApiError(`Invalid ${field} id. Use letters, digits, dot, dash or underscore.`, 400);
  }
  if (!input.label.trim()) throw new ApiError("Enter a connection label.", 400);
  await requestJson("/api/v1/integrations", {
    method: "POST", label: "Create connection",
    body: {
      mode: "manage", action: "connection.create", confirm: true,
      user: input.user, provider: input.provider, connection: input.connection,
      label: input.label.trim(), authMethod: input.authMethod, makeDefault: input.makeDefault,
    },
  }, signal, fetcher, bridge);
}

export type ComposioKeyKind = "organization" | "user" | "project" | "connect" | null;
export type ComposioSession = { mcpUrl: string; expiresAt: number | null };

const KEY_KINDS = new Set<Exclude<ComposioKeyKind, null>>(["organization", "user", "project", "connect"]);

/** `ck_…` keys are Composio Connect: they validate at the Connect MCP endpoint, not Platform. */
export async function readComposioKeyKind(
  user: string, connection: string, signal: AbortSignal,
  fetcher = fetch, bridge: ShellBridge = detectShellBridge(),
): Promise<ComposioKeyKind> {
  const query = new URLSearchParams({ user, connection }).toString();
  const payload = await requestJson(`/api/v1/integrations/composio/session?${query}`, {
    method: "GET", label: "Composio session",
  }, signal, fetcher, bridge);
  if (!isRecord(payload)) throw new ApiError("The MSO Composio response is invalid.", 502);
  const kind = payload.keyKind;
  if (kind === null || kind === undefined) return null;
  if (!KEY_KINDS.has(kind as Exclude<ComposioKeyKind, null>)) {
    throw new ApiError("The MSO Composio response is invalid.", 502);
  }
  return kind as ComposioKeyKind;
}

export async function createComposioSession(
  user: string, connection: string, refresh: boolean, signal: AbortSignal,
  fetcher = fetch, bridge: ShellBridge = detectShellBridge(),
): Promise<ComposioSession> {
  const payload = await requestJson("/api/v1/integrations/composio/session", {
    method: "POST", label: "Composio session", timeoutMs: 30_000,
    body: { user, connection, ...(refresh ? { refresh: true } : {}) },
  }, signal, fetcher, bridge);
  if (!isRecord(payload) || typeof payload.mcpUrl !== "string") {
    throw new ApiError("The MSO Composio response is invalid.", 502);
  }
  let url: URL;
  try { url = new URL(payload.mcpUrl); } catch { throw new ApiError("The MSO Composio response is invalid.", 502); }
  if (url.protocol !== "https:" || !url.hostname.endsWith("composio.dev")) {
    throw new ApiError("The MSO Composio response is invalid.", 502);
  }
  return { mcpUrl: url.toString(), expiresAt: typeof payload.expiresAt === "number" ? payload.expiresAt : null };
}

/** A workspace (credential owner) is the identity a named connection lives under. */
export type CreateUserInput = { user: string; label?: string };

export async function createIntegrationUser(
  input: CreateUserInput,
  signal: AbortSignal,
  fetcher = fetch,
  bridge: ShellBridge = detectShellBridge(),
): Promise<{ user: string }> {
  const user = input.user.trim();
  if (!IDENTITY.test(user)) {
    throw new ApiError("Invalid workspace id. Use letters, digits, dot, dash or underscore.", 400);
  }
  const label = (input.label ?? "").trim() || user;
  const payload = await requestJson("/api/v1/integrations", {
    method: "POST",
    label: "Create workspace",
    body: { mode: "manage", action: "user.create", confirm: true, user, label },
  }, signal, fetcher, bridge);
  if (!isRecord(payload) || payload.ok !== true) {
    throw new ApiError("The MSO workspace creation response is invalid.", 502);
  }
  return { user: isNonEmpty(payload.user) ? payload.user : user };
}

export type IntegrationConnectionVerification = {
  provider: string; connection: string; present: boolean; verified: boolean;
  state: string; missing: string[]; detail: string;
};

/** Read back one connection's resolved state. Presence and completeness only: no secret values. */
export async function verifyIntegrationConnection(
  user: string, provider: string, connection: string, signal: AbortSignal,
  fetcher = fetch, bridge: ShellBridge = detectShellBridge(),
): Promise<IntegrationConnectionVerification> {
  const canonical = canonicalProviderId(provider);
  const id = connection.trim();
  if (!id) throw new ApiError("Enter a connection id.", 400);
  const query = new URLSearchParams({ user }).toString();
  const payload = await requestJson(`/api/v1/integrations?${query}`, {
    method: "GET", label: "Connection check",
  }, signal, fetcher, bridge);
  const snapshot = validateIntegrationsSnapshot(payload);
  const match = snapshot.connections.find((row) => row.provider === canonical && row.id === id);
  if (!match) {
    return {
      provider: canonical, connection: id, present: false, verified: false,
      state: "missing", missing: [], detail: `No ${canonical} connection named ${id} exists for ${user}.`,
    };
  }
  const verified = match.verifiedAt !== null && match.lastCheckResult !== "error" && match.missing.length === 0;
  const gap = match.missing.length > 0 ? `missing ${match.missing.join(", ")}` : "not yet verified";
  return {
    provider: canonical, connection: id, present: true, verified, state: match.state, missing: match.missing,
    detail: match.lastCheckDetail ?? (verified ? "Connection is present and verified." : `Connection is present but ${gap}.`),
  };
}
