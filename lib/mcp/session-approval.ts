import { createHmac } from "node:crypto";
import { currentSessionPolicy, getApprovedDevice } from "@/lib/auth/device-store";
import { configuredSessionCookieScope } from "@/lib/auth/session-cookie";
import { deviceSessionValid } from "@/lib/auth/live-session";
import type { SessionContext } from "@/lib/auth/require-session";
import { audit } from "@/lib/host/audit-api";
import { tenantPreviewEnabled } from "@/lib/tenancy/mode";
import { maxScope, mcpEnabled } from "./scope";
import { sha256hex } from "./pkce";
import { MCP_TOOLSET_VERSION } from "./toolset";
import { mcpCatalogMode, legacyCallsAllowed } from "./v3/mode";
import type { McpClient, McpCode, McpSessionApproval, McpStore, McpToken } from "./store-types";
import { commitMcpStore, mutateMcpStore, readMcpStore } from "./store-state";

export const SESSION_APPROVAL_MS = 15 * 60_000;

type Target = Pick<McpSessionApproval, "clientId" | "resource" | "callbackHash">;

export function sessionBinding(auth: SessionContext, client: McpClient, target: Target): string | null {
  const { session, device } = auth;
  const secret = process.env.OS_SESSION_SECRET;
  if (!secret || secret.length < 32) return null;
  if (!mcpEnabled() || tenantPreviewEnabled() || auth.role !== "owner" || device.role !== "owner" ||
      !session.device_id || !deviceSessionValid(session, device) || session.ephemeral_viewer ||
      !client.redirectUris.some(uri => sha256hex(uri) === target.callbackHash)) return null;
  const identity = [
    "mso-session-v1", MCP_TOOLSET_VERSION, session.device_id, session.issued_at, session.expires_at, session.cookie_scope, session.cookie_epoch,
    device.approvedAt, device.roleRevision, device.secretHash, target.clientId, client.createdAt, client.profile,
    client.redirectUris, client.name, target.resource, target.callbackHash, maxScope(), mcpCatalogMode(), legacyCallsAllowed(),
  ];
  return createHmac("sha256", secret).update(JSON.stringify(identity)).digest("hex");
}

export function activeApproval(store: McpStore, binding: string) {
  return Object.entries(store.sessionApprovals ?? {}).find(([, row]) => row.binding === binding && row.expiresAt > Date.now());
}

export function recordApproval(event: "grant" | "reuse" | "revoke" | "deny" | "use" | "refused", clientId: string, deviceId?: string, project?: string | null) {
  return audit({
    action: "mcp.session", actor: deviceId ? "device:" + sha256hex(deviceId).slice(0, 16) : undefined,
    target: "client:" + sha256hex(clientId).slice(0, 16), ok: event !== "deny" && event !== "refused",
    detail: event, meta: { scope: "read", ...(project ? { project: sha256hex(project).slice(0, 16) } : {}) },
  });
}

export function revokeSessionApproval(store: McpStore, id: string) {
  if (store.sessionApprovals) delete store.sessionApprovals[id];
  for (const [hash, code] of Object.entries(store.codes)) if (code.sessionApprovalId === id) delete store.codes[hash];
  for (const token of Object.values(store.tokens)) if (token.sessionApprovalId === id) token.revokedAt ??= Date.now();
}

export async function liveApproval(store: McpStore, credential: McpCode | McpToken) {
  const id = credential.sessionApprovalId;
  const grant = id && Object.hasOwn(store.sessionApprovals ?? {}, id) ? store.sessionApprovals![id] : null;
  if (!grant || credential.scope !== "read" || credential.tenantBinding || credential.clientId !== grant.clientId ||
      credential.resource !== grant.resource || !Number.isSafeInteger(grant.expiresAt) || grant.expiresAt <= Date.now() ||
      grant.expiresAt > Math.min(grant.loginExpiresAt, Date.now() + SESSION_APPROVAL_MS) ||
      credential.expiresAt > grant.expiresAt || credential.expiresAt <= Date.now()) return null;
  const client = store.clients[credential.clientId];
  if (!client || credential.profile !== client.profile ||
      ("redirectUri" in credential && (credential.offlineAccess || sha256hex(credential.redirectUri) !== grant.callbackHash))) return null;
  const [device, policy] = await Promise.all([getApprovedDevice(grant.deviceId), currentSessionPolicy(configuredSessionCookieScope())]);
  if (!device) return null;
  const session = { device_id: grant.deviceId, issued_at: grant.issuedAt, expires_at: grant.loginExpiresAt,
    cookie_epoch: policy.epoch, cookie_scope: policy.scope };
  const binding = sessionBinding({ session, device, role: device.role }, client, grant);
  return binding && binding === grant.binding ? grant : null;
}

export function sessionLimits(project: string | null): Pick<McpToken, "allowedTools" | "toolArgumentConstraints"> {
  if (!project) return { allowedTools: ["mso_help"], toolArgumentConstraints: {} };
  if (mcpCatalogMode() === "legacy" && legacyCallsAllowed()) {
    return { allowedTools: ["mso_help", "project_capabilities"], toolArgumentConstraints: { project_capabilities: { project: [project] } } };
  }
  return { allowedTools: ["mso_help", "mso_project"], toolArgumentConstraints: { mso_project: { action: ["capabilities"], project: [project] } } };
}

/** Session codes never enter the renewable OAuth grant path. */
export function storeSessionAccess(code: McpCode, access: string) {
  return mutateMcpStore(async () => {
    const store = await readMcpStore();
    const grant = await liveApproval(store, code);
    if (!grant || grant.expiresAt - Date.now() < 1000) return null;
    store.tokens[sha256hex(access)] = {
      label: "MCP session · " + code.clientId.slice(0, 14), clientId: code.clientId, resource: code.resource,
      scope: "read", profile: code.profile, sessionApprovalId: code.sessionApprovalId, grantId: code.sessionApprovalId,
      createdAt: Date.now(), expiresAt: grant.expiresAt, ...sessionLimits(grant.project),
    };
    await commitMcpStore(store);
    return grant.expiresAt;
  });
}
