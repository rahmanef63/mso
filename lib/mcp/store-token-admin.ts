import { randomBytes, randomUUID } from "node:crypto";
import { recordApproval, revokeSessionApproval } from "./session-approval";
import { sha256hex } from "./pkce";
import type { Scope } from "./scope";
import { commitMcpStore as write, getPendingLastUsed, mutateMcpStore as mutate, readMcpStore as read, sweepMcpStore as sweep } from "./store-state";
import type { McpToken, TokenView } from "./store-types";
import { abortMcpTokenWaits } from "./token-waits";

const EXACT_TOKEN_ID_RE = /^[a-f0-9]{16}$/;
const EXACT_TOKEN_HASH_RE = /^[a-f0-9]{64}$/;

export async function listTokens(): Promise<TokenView[]> {
  const store = await read();
  const now = Date.now();
  return Object.entries(store.tokens)
    .map(([hash, token]) => {
      const pendingUsed = getPendingLastUsed(hash);
      const lastUsedAt = pendingUsed ? Math.max(token.lastUsedAt ?? 0, pendingUsed) : token.lastUsedAt;
      const view = { ...token };
      if (view.sessionApprovalId !== undefined) {
        delete view.sessionApprovalId;
        delete view.grantId;
      }
      return {
        ...view,
        ...(lastUsedAt !== undefined ? { lastUsedAt } : {}),
        id: hash.slice(0, 16),
        status: token.revokedAt
          ? ("revoked" as const)
          : token.expiresAt > 0 && token.expiresAt < now
            ? ("expired" as const)
            : ("active" as const),
      };
    })
    .sort((a, b) => b.createdAt - a.createdAt);
}

export function revokeToken(id: string): Promise<boolean> {
  if (typeof id !== "string" || (!EXACT_TOKEN_ID_RE.test(id) && !EXACT_TOKEN_HASH_RE.test(id))) {
    return Promise.resolve(false);
  }
  return mutate(async () => {
    const store = await read();
    const hit = id.length === 64
      ? (Object.hasOwn(store.tokens, id) ? id : undefined)
      : Object.keys(store.tokens).find((hash) => hash.slice(0, 16) === id);
    if (!hit || store.tokens[hit].revokedAt) return false;
    const now = Date.now();
    const grantId = store.tokens[hit].grantId;
    const sessionId = store.tokens[hit].sessionApprovalId;
    const session = sessionId ? store.sessionApprovals?.[sessionId] : undefined;
    if (sessionId) revokeSessionApproval(store, sessionId);
    for (const token of Object.values(store.tokens)) {
      if (token === store.tokens[hit] || (grantId && token.grantId === grantId)) token.revokedAt = now;
    }
    if (grantId) {
      for (const refresh of Object.values(store.refreshTokens)) {
        if (refresh.grantId === grantId) refresh.revokedAt = now;
      }
    }
    await write(store);
    if (session) await recordApproval("revoke", session.clientId, session.deviceId, session.project);
    for (const [hash,token] of Object.entries(store.tokens)) if (token.revokedAt) abortMcpTokenWaits(hash);
    return true;
  });
}

export function revokeAllTokens(): Promise<number> {
  return mutate(async () => {
    const store = await read();
    let count = 0;
    const now = Date.now();
    // Collected before the write: its sweep keeps only the newest revoked records.
    const hashes = Object.keys(store.tokens);
    for (const token of Object.values(store.tokens)) {
      if (!token.revokedAt) {
        token.revokedAt = now;
        count += 1;
      }
    }
    for (const token of Object.values(store.refreshTokens)) {
      if (!token.revokedAt) token.revokedAt = now;
    }
    // An approved but unredeemed code would otherwise mint a new grant after "revoke all".
    const codes = Object.keys(store.codes).length;
    store.codes = {};
    const grants = Object.entries(store.sessionApprovals ?? {});
    for (const [id] of grants) revokeSessionApproval(store, id);
    if (count || codes || Object.keys(store.refreshTokens).length || grants.length) await write(store);
    for (const [, grant] of grants) await recordApproval("revoke", grant.clientId, grant.deviceId, grant.project);
    for (const hash of hashes) abortMcpTokenWaits(hash);
    return count;
  });
}

export function mintPatToken(input: {
  label: string;
  scope: Scope;
  ttlDays?: number | null;
}): Promise<{ rawToken: string; tokenView: TokenView }> {
  return mutate(async () => {
    const store = sweep(await read());
    const rawToken = "mso_pat_" + randomUUID().replaceAll("-", "") + randomBytes(16).toString("hex");
    const now = Date.now();
    const ttlDays = typeof input.ttlDays === "number" && input.ttlDays > 0 ? input.ttlDays : 0;
    const expiresAt = ttlDays > 0 ? now + ttlDays * 24 * 60 * 60 * 1000 : 0;
    const label = input.label.trim().slice(0, 80) || "Personal Access Token";
    const tokenRec: McpToken = { label, clientId: "manual:pat:" + randomUUID().replaceAll("-", "").slice(0, 24), scope: input.scope, createdAt: now, expiresAt };
    const hash = sha256hex(rawToken);
    store.tokens[hash] = tokenRec;
    await write(store);
    return { rawToken, tokenView: { ...tokenRec, id: hash.slice(0, 16), status: "active" as const } };
  });
}
