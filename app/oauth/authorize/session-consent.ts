import { getSessionContext } from "@/lib/auth/require-session";
import { randomToken, sha256hex } from "@/lib/mcp/pkce";
import { denyUrl } from "@/lib/mcp/redirect";
import { CODE_TTL_MS, type McpClient } from "@/lib/mcp/store";
import { commitMcpStore, mutateMcpStore, readMcpStore } from "@/lib/mcp/store-state";
import {
  activeApproval, liveApproval, recordApproval, revokeSessionApproval,
  SESSION_APPROVAL_MS, sessionBinding,
} from "@/lib/mcp/session-approval";
import type { ApprovalResult } from "./actions";

type Proof = { binding: string; signature: string; activeId?: string; expiresAt: number };
const proofs = new Map<string, Proof>();
const proofFields = ["client_id", "redirect_uri", "code_challenge", "code_challenge_method", "state", "resource", "issuer", "offline_access"];
const fields = new Set([...proofFields, "scope", "session_proof", "session_project", "session_approval"]);
const signature = (data: Record<string, string>, binding: string) => sha256hex(JSON.stringify([binding, ...proofFields.map(key => data[key])]));
const targetOf = (data: Record<string, string>) => ({
  clientId: data.client_id, resource: data.resource, callbackHash: sha256hex(data.redirect_uri),
});

export async function sessionConsentOffer(data: Record<string, string>, client: McpClient) {
  const auth = await getSessionContext();
  if (!auth || data.offline_access !== "0" || data.code_challenge_method !== "S256" ||
      !/^[A-Za-z0-9_-]{43}$/.test(data.code_challenge)) return null;
  const binding = sessionBinding(auth, client, targetOf(data));
  if (!binding) return null;
  const active = activeApproval(await readMcpStore(), binding);
  const now = Date.now();
  const end = active?.[1].expiresAt ?? Math.min(auth.session.expires_at, now + SESSION_APPROVAL_MS);
  if (end - now < 1000) return null;
  for (const [key, value] of proofs) if (value.expiresAt <= now) proofs.delete(key);
  if (proofs.size >= 512) proofs.delete(proofs.keys().next().value!);
  const proof = randomToken("");
  proofs.set(sha256hex(proof), { binding, signature: signature(data, binding), activeId: active?.[0], expiresAt: Math.min(end, now + 120_000) });
  return {
    proof, account: auth.device.label, expiresInSeconds: Math.floor((end - now) / 1000),
    activeUntil: active?.[1].expiresAt ?? null, project: active?.[1].project ?? null,
  };
}

export async function decideSessionConsent(form: FormData, client: McpClient | null): Promise<ApprovalResult> {
  const key = sha256hex(String(form.get("session_proof") ?? ""));
  const proof = proofs.get(key);
  proofs.delete(key);
  const auth = await getSessionContext();
  const clientId = String(form.get("client_id") ?? "");
  async function refuse(): Promise<ApprovalResult> {
    await recordApproval("refused", clientId, auth?.session.device_id);
    return { ok: false, error: "Session approval unavailable or changed. Re-open the authorization request." };
  }
  if (!proof || proof.expiresAt <= Date.now() || !auth?.session.device_id || !client ||
      form.get("scope") !== "read" || form.get("offline_access") !== "0") return refuse();
  const data: Record<string, string> = Object.create(null);
  for (const [field, value] of form.entries()) {
    if (!fields.has(field) || typeof value !== "string" || Object.hasOwn(data, field)) return refuse();
    data[field] = value;
  }
  const target = targetOf(data);
  const binding = sessionBinding(auth, client, target);
  if (!binding || proof.signature !== signature(data, binding)) return refuse();
  const decision = data.session_approval;
  if (decision === "deny") {
    const redirectTo = denyUrl(data.redirect_uri, data.state, data.issuer);
    if (!redirectTo) return refuse();
    await recordApproval("deny", clientId, auth.session.device_id);
    return { ok: true, denied: true, redirectTo };
  }
  if (decision !== "grant" && decision !== "reuse" && decision !== "revoke") return refuse();
  const project = data.session_project?.trim() || null;
  if (project && decision !== "revoke") {
    const { resolveProjectHint } = await import("@/lib/host/projects-api");
    const exact = /^[a-f0-9]{32}\/[^/]{1,255}$/.test(project) && await resolveProjectHint(project).catch(() => null);
    if (!exact || exact.matchedBy !== "id" || exact.id !== project) {
      await recordApproval("refused", clientId, auth.session.device_id);
      return { ok: false, error: "Select one exact project ID or leave the optional project blank." };
    }
  }

  const session = auth.session;
  const deviceId = auth.session.device_id;
  const code = randomToken("mso_code_");
  const saved = await mutateMcpStore(async () => {
    const store = await readMcpStore(), now = Date.now();
    const active = activeApproval(store, binding);
    if (proof.expiresAt <= now || active?.[0] !== proof.activeId || Boolean(active) !== (decision !== "grant")) return false;
    if (decision === "revoke" && active) {
      revokeSessionApproval(store, active[0]);
    } else {
      const id = active?.[0] ?? randomToken("session_", 16);
      const grant = active?.[1] ?? {
        ...target, deviceId, issuedAt: session.issued_at, loginExpiresAt: session.expires_at,
        expiresAt: Math.min(session.expires_at, now + SESSION_APPROVAL_MS), binding, project,
      };
      if (grant.project !== project) return false;
      (store.sessionApprovals ??= {})[id] = grant;
      const record = {
        clientId, redirectUri: data.redirect_uri, codeChallenge: data.code_challenge, scope: "read" as const,
        resource: data.resource, profile: client.profile, offlineAccess: false, sessionApprovalId: id,
        expiresAt: Math.min(grant.expiresAt, now + CODE_TTL_MS),
      };
      if (!await liveApproval(store, record)) return false;
      store.codes[sha256hex(code)] = record;
    }
    await commitMcpStore(store);
    return true;
  });
  if (!saved) return refuse();
  if (decision !== "reuse") {
    for (const [key, pending] of proofs) if (pending.binding === binding) proofs.delete(key);
  }
  await recordApproval(decision, clientId, deviceId, project);
  if (decision === "revoke") return { ok: true, revoked: true };
  const destination = new URL(data.redirect_uri);
  destination.searchParams.set("code", code);
  if (data.state) destination.searchParams.set("state", data.state);
  destination.searchParams.set("iss", data.issuer);
  return { ok: true, redirectTo: destination.toString() };
}
