import { expandOwnerStorePath } from "@/lib/owner-store-path.js";
import { withSecurityStoreLock } from "@/lib/security-store-lock";
import { constants, promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { McpStore } from "./store-types";

const STORE_PATH = expandOwnerStorePath(process.env.OS_MCP_STORE ?? path.join(os.homedir(), ".mso", "mcp.json"));
const MAX_CLIENTS = 64;
const MAX_STORE_BYTES = 4 * 1024 * 1024;
const TOUCH_FLUSH_INTERVAL_MS = 60_000;
const MAX_PENDING_TOUCHES = 2048;
const empty = (): McpStore => ({ clients: {}, codes: {}, tokens: {}, refreshTokens: {}, spentRefreshTokens: {} });

const pendingLastUsed = new Map<string, number>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let shutdownHooked = false;

export function getPendingLastUsed(hash: string): number | undefined {
  return pendingLastUsed.get(hash);
}

function applyPendingTouches(store: McpStore): { snapshot: [string, number][]; changed: boolean } {
  const snapshot = [...pendingLastUsed.entries()];
  let changed = false;
  for (const [hash, ts] of snapshot) {
    const rec = store.tokens[hash];
    if (rec && (rec.lastUsedAt ?? 0) < ts) {
      rec.lastUsedAt = ts;
      changed = true;
    }
  }
  return { snapshot, changed };
}

function commitPendingTouches(snapshot: [string, number][]): void {
  for (const [hash, ts] of snapshot) {
    if (pendingLastUsed.get(hash) === ts) pendingLastUsed.delete(hash);
  }
  if (pendingLastUsed.size === 0 && flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
}

export function flushTokenTouches(): Promise<void> {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (pendingLastUsed.size === 0) return Promise.resolve();
  return mutateMcpStore(async () => {
    if (pendingLastUsed.size === 0) return;
    const store = await readMcpStore();
    const { snapshot, changed } = applyPendingTouches(store);
    if (changed) await writeMcpStore(store, snapshot);
    else commitPendingTouches(snapshot);
  });
}

export function recordTokenTouch(hash: string, now = Date.now()): void {
  if (!hash) return;
  if (!pendingLastUsed.has(hash) && pendingLastUsed.size >= MAX_PENDING_TOUCHES) {
    const oldest = pendingLastUsed.keys().next().value;
    if (oldest !== undefined) pendingLastUsed.delete(oldest);
  }
  const prev = pendingLastUsed.get(hash) ?? 0;
  if (now > prev) pendingLastUsed.set(hash, now);
  if (!flushTimer) {
    flushTimer = setTimeout(() => {
      flushTimer = null;
      void flushTokenTouches().catch(() => undefined);
    }, TOUCH_FLUSH_INTERVAL_MS);
    flushTimer.unref?.();
  }
  if (!shutdownHooked) {
    shutdownHooked = true;
    process.once("beforeExit", () => {
      if (pendingLastUsed.size > 0) void flushTokenTouches().catch(() => undefined);
    });
  }
}

export async function readMcpStore(): Promise<McpStore> {
  let raw: string;
  let handle: Awaited<ReturnType<typeof fs.open>> | undefined;
  try {
    handle = await fs.open(STORE_PATH, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const before = await handle.stat();
    if (!before.isFile() || before.size > MAX_STORE_BYTES) throw new Error("MCP credential store size limit reached");
    const bytes = Buffer.alloc(before.size + 1);
    let used = 0;
    while (used < bytes.length) {
      const { bytesRead } = await handle.read(bytes, used, bytes.length - used, used);
      if (!bytesRead) break;
      used += bytesRead;
    }
    const after = await handle.stat();
    if (used !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs) throw new Error("MCP credential store changed while reading");
    raw = bytes.subarray(0, used).toString("utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return empty();
    throw error;
  } finally { await handle?.close(); }
  const parsed = JSON.parse(raw) as Partial<McpStore>;
  return {
    sessionApprovals: parsed.sessionApprovals ?? {},
    clients: parsed.clients ?? {},
    codes: parsed.codes ?? {},
    tokens: parsed.tokens ?? {},
    refreshTokens: parsed.refreshTokens ?? {},
    spentRefreshTokens: parsed.spentRefreshTokens ?? {},
  };
}

async function writeMcpStore(store: McpStore, preApplied?: [string, number][]): Promise<void> {
  const snapshot = preApplied ?? applyPendingTouches(store).snapshot;
  sweepMcpStore(store);
  const limits = { sessionApprovals: 256, clients: MAX_CLIENTS, codes: 256, tokens: 2048, refreshTokens: 256, spentRefreshTokens: 4096 };
  for (const [key, limit] of Object.entries(limits)) if (Object.keys(store[key as keyof McpStore] ?? {}).length > limit) throw new Error("MCP credential store capacity reached");
  for (const clientId of new Set(Object.values(store.tokens).map((token) => token.clientId))) {
    if (Object.values(store.tokens).filter((token) => token.clientId === clientId).length > 256 || Object.values(store.refreshTokens).filter((token) => token.clientId === clientId).length > 16) throw new Error("MCP client credential capacity reached");
  }
  const serialized = JSON.stringify(store, null, 2);
  if (Buffer.byteLength(serialized) > MAX_STORE_BYTES) throw new Error("MCP credential store size limit reached");
  await fs.mkdir(path.dirname(STORE_PATH), { recursive: true, mode: 0o700 });
  const tmp = `${STORE_PATH}.${process.pid}.tmp`;
  await fs.writeFile(tmp, serialized, { encoding: "utf8", mode: 0o600 });
  await fs.rename(tmp, STORE_PATH);
  commitPendingTouches(snapshot);
}

let mutationChain: Promise<unknown> = Promise.resolve();

export function mutateMcpStore<T>(fn: () => Promise<T>): Promise<T> {
  const locked = () => withSecurityStoreLock(STORE_PATH, fn);
  const run = mutationChain.then(locked, locked);
  mutationChain = run.then(() => undefined, () => undefined);
  return run;
}

export function sweepMcpStore(store: McpStore): McpStore {
  const now = Date.now();
  for (const [key, grant] of Object.entries(store.sessionApprovals ?? {})) {
    if (grant.expiresAt <= now) delete store.sessionApprovals![key];
  }
  for (const [key, value] of Object.entries(store.codes)) {
    if (value.expiresAt < now) delete store.codes[key];
  }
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
  // Recent replay detection is retained; older hashes still cannot mint tokens.
  const families = new Map<string, string[]>();
  for (const [key, token] of Object.entries(store.spentRefreshTokens)) {
    const keys = families.get(token.grantId) ?? []; keys.push(key); families.set(token.grantId, keys);
    if (keys.length > 256) delete store.spentRefreshTokens[keys.shift()!];
  }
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

export function assertMcpClientCapacity(store: McpStore): void {
  if (Object.keys(store.clients).length >= MAX_CLIENTS) throw new Error("MCP client registration capacity reached");
}

export async function commitMcpStore(store: McpStore): Promise<void> {
  await writeMcpStore(store);
}
