import { isDeepStrictEqual } from "node:util";
import type { McpRefreshToken, McpStore } from "./store-types";

// Retention rules for ~/.mso/mcp.json. Every mutation runs these before the capacity
// checks in store-state.ts, so normal use can never fill the store to the point where
// those checks refuse all writes, including the owner's revocation.

export const MAX_CLIENT_GRANTS = 16;
export const MAX_SPENT_REFRESH = 4096;
const MAX_SPENT_PER_GRANT = 256;

/**
 * A client that caches its client_id (ChatGPT) opens a new 90-day grant on every
 * reconnect and abandons the old one. Retire the least recently refreshed grants
 * instead of refusing the connection the owner has just approved. Grants of
 * different tenants never displace each other.
 */
function retireExcessGrants(store: McpStore, now: number): void {
  const groups: McpRefreshToken[][] = [];
  const newestFirst = Object.values(store.refreshTokens)
    .filter((refresh) => !refresh.revokedAt && refresh.expiresAt >= now)
    .reverse()
    .sort((a, b) => b.createdAt - a.createdAt);
  for (const refresh of newestFirst) {
    const group = groups.find(([first]) => first.clientId === refresh.clientId && isDeepStrictEqual(first.tenantBinding, refresh.tenantBinding));
    if (group) group.push(refresh); else groups.push([refresh]);
  }
  for (const refresh of groups.flatMap((group) => group.slice(MAX_CLIENT_GRANTS))) {
    refresh.revokedAt = now;
    for (const token of Object.values(store.tokens)) if (token.grantId === refresh.grantId) token.revokedAt ??= now;
  }
}

/** Spent hashes only detect replay against a live grant. Oldest entries go first; they still cannot mint tokens. */
function pruneSpentRefreshTokens(store: McpStore, now: number): void {
  const live = new Set([
    ...Object.values(store.refreshTokens).map((refresh) => refresh.grantId),
    ...Object.values(store.tokens).filter((token) => !token.revokedAt && token.expiresAt >= now).map((token) => token.grantId),
  ]);
  const families = new Map<string, string[]>();
  for (const [key, token] of Object.entries(store.spentRefreshTokens)) {
    if (!live.has(token.grantId)) { delete store.spentRefreshTokens[key]; continue; }
    const keys = families.get(token.grantId) ?? []; keys.push(key); families.set(token.grantId, keys);
    if (keys.length > MAX_SPENT_PER_GRANT) delete store.spentRefreshTokens[keys.shift()!];
  }
  const kept = Object.keys(store.spentRefreshTokens);
  for (const key of kept.slice(0, Math.max(0, kept.length - MAX_SPENT_REFRESH))) delete store.spentRefreshTokens[key];
}

export function sweepMcpStore(store: McpStore): McpStore {
  const now = Date.now();
  for (const [key, grant] of Object.entries(store.sessionApprovals ?? {})) {
    if (grant.expiresAt <= now) delete store.sessionApprovals![key];
  }
  for (const [key, value] of Object.entries(store.codes)) {
    if (value.expiresAt < now) delete store.codes[key];
  }
  retireExcessGrants(store, now);
  // An expired ACCESS record is still the only handle the admin surface has on the
  // GRANT: the refresh token outlives it by 90 days, and revokeToken() finds the
  // grant through the access record. Sweeping it therefore deleted the one thing
  // that could revoke a live grant — listTokens() showed nothing, revokeToken()
  // returned false, and the refresh token kept minting. Keep one tombstone per
  // grant while a usable refresh token still points at it; the "expired" status
  // listTokens() already computes is the state that was meant to be shown.
  const liveGrantIds = new Set(
    Object.values(store.refreshTokens)
      .filter((refresh) => !refresh.revokedAt && refresh.expiresAt >= now)
      .map((refresh) => refresh.grantId)
      .filter((grantId): grantId is string => Boolean(grantId)),
  );
  for (const [key, value] of Object.entries(store.tokens)) {
    if (!(value.expiresAt > 0 && value.expiresAt < now)) continue;
    if (value.grantId && liveGrantIds.has(value.grantId)) continue;
    delete store.tokens[key];
  }
  // One tombstone per grant is enough to keep the handle alive; every rotation adds
  // another expired record, so collapse to the newest and let the rest go.
  const expiredByGrant = new Map<string, { key: string; createdAt: number }>();
  for (const [key, value] of Object.entries(store.tokens)) {
    if (!(value.expiresAt > 0 && value.expiresAt < now) || !value.grantId) continue;
    const seen = expiredByGrant.get(value.grantId);
    if (!seen || seen.createdAt < value.createdAt) expiredByGrant.set(value.grantId, { key, createdAt: value.createdAt });
  }
  for (const [key, value] of Object.entries(store.tokens)) {
    if (!(value.expiresAt > 0 && value.expiresAt < now) || !value.grantId) continue;
    if (expiredByGrant.get(value.grantId)?.key !== key) delete store.tokens[key];
  }
  const revoked = Object.entries(store.tokens).filter(([, token]) => token.revokedAt).sort((a, b) => (b[1].revokedAt ?? 0) - (a[1].revokedAt ?? 0));
  for (const [key] of revoked.slice(256)) delete store.tokens[key];
  for (const [key, value] of Object.entries(store.refreshTokens)) {
    if (value.expiresAt < now || value.revokedAt) delete store.refreshTokens[key];
  }
  for (const [key, value] of Object.entries(store.spentRefreshTokens)) {
    if (value.expiresAt < now) delete store.spentRefreshTokens[key];
  }
  pruneSpentRefreshTokens(store, now);
  const referenced = referencedClientIds(store);
  for (const [id, client] of Object.entries(store.clients)) {
    if (!referenced.has(id) && client.createdAt + 3_600_000 < now) delete store.clients[id];
  }
  return store;
}

function referencedClientIds(store: McpStore): Set<string> {
  const now = Date.now();
  return new Set([
    ...Object.values(store.sessionApprovals ?? {}).filter((row) => row.expiresAt > now).map((row) => row.clientId),
    ...Object.values(store.codes).filter((row) => row.expiresAt >= now).map((row) => row.clientId),
    ...Object.values(store.tokens).filter((row) => !row.revokedAt && (row.expiresAt === 0 || row.expiresAt >= now)).map((row) => row.clientId),
    ...Object.values(store.refreshTokens).filter((row) => !row.revokedAt && (row.expiresAt === 0 || row.expiresAt >= now)).map((row) => row.clientId),
  ].filter(Boolean));
}
