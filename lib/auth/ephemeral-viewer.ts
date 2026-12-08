import crypto from "node:crypto";
import {
  EPHEMERAL_VIEWER_PREFIX,
  isEphemeralViewerDeviceId,
  MAX_EPHEMERAL_VIEWER_TTL_MS,
  MIN_SECRET_LEN,
  signSession,
} from "./session";

// Process-global registry so bundled route/tool chunks share the same active
// ephemeral capture token set (mirrors READER_SLOT in require-session.ts).
const EPHEMERAL_SLOT = Symbol.for("mso.ephemeralViewerSessions");
type EphemeralSlot = { [EPHEMERAL_SLOT]?: Map<string, number> };

function registry(): Map<string, number> {
  const g = globalThis as EphemeralSlot;
  if (!g[EPHEMERAL_SLOT]) g[EPHEMERAL_SLOT] = new Map<string, number>();
  return g[EPHEMERAL_SLOT];
}

function pruneExpired(map: Map<string, number>, now: number): void {
  for (const [id, expiresAt] of map) {
    if (expiresAt <= now) map.delete(id);
  }
}

export interface EphemeralViewerSession {
  token: string;
  deviceId: string;
  expiresAt: number;
  revoke: () => void;
}

/**
 * Mint an ephemeral, synthetic viewer-only session for internal screen capture.
 * Never references or reads an approved Owner/Operator device, cannot escalate
 * above `viewer`, and is immediately revocable once capture finishes.
 */
export function mintEphemeralViewerSession(
  policy: { scope: string; epoch: string },
  secret: string,
  ttlMs = 60_000,
): EphemeralViewerSession {
  if (!secret || secret.length < MIN_SECRET_LEN) {
    throw new Error("OS_SESSION_SECRET is not configured strongly enough");
  }
  const now = Date.now();
  const boundedTtl = Math.min(Math.max(Math.round(ttlMs), 1_000), MAX_EPHEMERAL_VIEWER_TTL_MS);
  const expiresAt = now + boundedTtl;
  const deviceId = `${EPHEMERAL_VIEWER_PREFIX}${crypto.randomBytes(16).toString("hex")}`;
  const map = registry();
  pruneExpired(map, now);
  map.set(deviceId, expiresAt);

  const token = signSession(
    {
      issued_at: now,
      expires_at: expiresAt,
      device_id: deviceId,
      cookie_scope: policy.scope,
      cookie_epoch: policy.epoch,
      ephemeral_viewer: true,
    },
    secret,
  );
  return {
    token,
    deviceId,
    expiresAt,
    revoke: () => revokeEphemeralViewerSession(deviceId),
  };
}

export function isActiveEphemeralViewerSession(deviceId: string, now = Date.now()): boolean {
  if (!isEphemeralViewerDeviceId(deviceId)) return false;
  const map = registry();
  pruneExpired(map, now);
  const expiresAt = map.get(deviceId);
  return expiresAt !== undefined && expiresAt > now;
}

export function revokeEphemeralViewerSession(deviceId: string): void {
  registry().delete(deviceId);
}
