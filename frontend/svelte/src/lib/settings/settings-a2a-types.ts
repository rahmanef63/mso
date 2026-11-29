import type { ShellBridge } from "../shell-bridge.ts";

// Shapes mirrored from lib/a2a/types.ts and lib/a2a/inbound-config.ts. Only the
// fields the Settings panel renders are modeled; anything else in the response is
// dropped so a backend addition can never leak into the DOM.

export type A2AAgentRow = {
  id: string;
  alias: string;
  cardName: string;
  cardVersion: string;
  cardUrl: string;
  requiresAuthentication: boolean;
  securitySchemeNames: string[];
  capabilities: Record<string, boolean>;
  credentialProfileId?: string;
};

export type A2ACredentialRow = {
  id: string;
  agentId: string;
  label: string;
  kind: "api-key" | "bearer" | "oauth2";
  schemeName?: string;
  headerName?: string;
  expiresAt?: string;
};

export type A2AInboundTokenRow = {
  id: string;
  label: string;
  scope: "read" | "write" | "exec";
  createdAt: string;
};

export type A2ATaskRow = {
  id: string;
  principal: string;
  scope: string;
  active: boolean;
  state: string;
  updatedAt: string;
};

export type A2AAuditRow = {
  ts?: string;
  action?: string;
  actor?: string;
  target?: string;
  ok?: boolean;
  detail?: string;
};

export type A2AInboundConfig = {
  enabled: boolean;
  origin: string | null;
  cardUrl: string | null;
  protocolUrl: string | null;
  reason?: string;
};

export type A2ASettingsState = {
  inbound: A2AInboundConfig;
  agents: A2AAgentRow[];
  credentials: A2ACredentialRow[];
  inboundTokens: A2AInboundTokenRow[];
  tasks: A2ATaskRow[];
  activity: A2AAuditRow[];
};

export type A2AInboundTokenCreated = { token: string; profile: A2AInboundTokenRow };

export type A2AActionBody =
  | { action: "register"; url: string; alias?: string }
  | { action: "remove"; target: string }
  | { action: "credential-create"; agentId: string; label: string; secret: string; kind: "api-key" | "bearer" | "oauth2"; schemeName?: string; headerName?: string; expiresAt?: string; activate?: boolean }
  | { action: "credential-use"; target: string; credentialId?: string }
  | { action: "credential-remove"; credentialId: string }
  | { action: "inbound-token-create"; label: string; scope: "read" | "write" | "exec" }
  | { action: "inbound-token-remove"; tokenId: string };

export type A2AHttpMethod = "GET" | "POST";

export type A2ARequestOptions = {
  readonly method: A2AHttpMethod;
  readonly path: string;
  readonly label: string;
  readonly body?: Record<string, unknown>;
};

export type A2ARequestFn = (options: A2ARequestOptions) => Promise<unknown>;

export type A2AStatusPayload = A2ASettingsState;

export type SettingsBridge = ShellBridge;
