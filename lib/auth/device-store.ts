import { randomUUID } from "node:crypto";
import {
  DeviceRoleError, isDeviceRole, type DeviceRole,
} from "./roles";
import { isValidSecretHash, sanitizeDeviceLabel } from "./device-secret";
import type { ApprovedDevice, DeviceStore, PendingDevice, SessionPolicy } from "./device-store-types";
import {
  MAX_PENDING,
  mutateDeviceStore,
  readDeviceStore,
  writeDeviceStore,
} from "./device-store-io";

export { isValidDeviceId } from "./device-store-io";

// Server-side device allowlist, implemented for the VPS control plane. The login
// password is a weak/memorable factor; the strong factor is a 128-bit device
// id paired with a per-device cryptographic secret hash bound via HttpOnly cookie.
// A new device with the right password is NOT let in — it lands in `pending`
// until an approved device (or the CLI) promotes it. A role then constrains the
// approved browser at every API call.

export type { ApprovedDevice, DeviceStore, PendingDevice, SessionPolicy } from "./device-store-types";

const COOKIE_SCOPE_RE = /^(?:host|domain:[a-z0-9.-]{1,253})$/;

function ownerCount(store: DeviceStore): number {
  return Object.values(store.approved).filter((entry) => entry.role === "owner").length;
}

/**
 * Return the durable generation for the current cookie scope. Every actual scope
 * transition rotates the epoch, so A → host → A can never revive a token minted
 * during the earlier A generation even if the browser retained that cookie.
 */
export async function currentSessionPolicy(scope: string): Promise<SessionPolicy> {
  if (!COOKIE_SCOPE_RE.test(scope)) throw new Error("invalid_session_cookie_scope");
  // Session validation is read-heavy. Avoid taking the cross-process mutation
  // lock when the durable policy already matches this process configuration.
  const current = await readDeviceStore();
  if (current.sessionPolicy?.scope === scope) return current.sessionPolicy;
  return mutateDeviceStore(async () => {
    // Recheck under the lock so only one contender rotates a scope transition.
    const store = await readDeviceStore();
    if (store.sessionPolicy?.scope === scope) return store.sessionPolicy;
    const sessionPolicy = { scope, epoch: randomUUID(), changedAt: Date.now() };
    store.sessionPolicy = sessionPolicy;
    await writeDeviceStore(store);
    return sessionPolicy;
  });
}

export async function getApprovedDevice(deviceId: string): Promise<ApprovedDevice | null> {
  const store = await readDeviceStore();
  return store.approved[deviceId] ?? null;
}

export function invalidateDeviceSessions(deviceId: string): Promise<void> {
  return mutateDeviceStore(async () => {
    const store = await readDeviceStore();
    if (store.approved[deviceId]) {
      store.approved[deviceId].sessionsRevokedAt = Date.now();
      await writeDeviceStore(store);
    }
  });
}

export async function isApproved(deviceId: string): Promise<boolean> { return (await getApprovedDevice(deviceId)) !== null; }

/** Mark an approved device as just-seen (best effort). */
export function touchApproved(deviceId: string): Promise<void> {
  return mutateDeviceStore(async () => {
    const store = await readDeviceStore();
    const entry = store.approved[deviceId];
    if (!entry) return;
    entry.lastSeen = Date.now();
    delete store.pending[deviceId];
    await writeDeviceStore(store);
  });
}

export async function listDevices(): Promise<DeviceStore> {
  return readDeviceStore();
}

/** Return a copy of the device store with internal secret hashes stripped for API responses. */
export function publicDeviceStore(store: DeviceStore): DeviceStore {
  const approved: Record<string, ApprovedDevice> = {};
  for (const [id, entry] of Object.entries(store.approved)) {
    const rest = { ...entry };
    delete rest.secretHash;
    approved[id] = rest;
  }
  const pending: Record<string, PendingDevice> = {};
  for (const [id, entry] of Object.entries(store.pending)) {
    const rest = { ...entry };
    delete rest.secretHash;
    pending[id] = rest;
  }
  return {
    approved,
    pending,
    ...(store.sessionPolicy ? { sessionPolicy: store.sessionPolicy } : {}),
  };
}

/** Bind a per-device secret hash onto a legacy approved device once (never overwrites). */
export function bindApprovedDeviceSecret(deviceId: string, secretHash: string): Promise<boolean> {
  if (!isValidSecretHash(secretHash)) return Promise.resolve(false);
  return mutateDeviceStore(async () => {
    const store = await readDeviceStore();
    const entry = store.approved[deviceId];
    if (!entry || entry.secretHash) return false;
    entry.secretHash = secretHash;
    await writeDeviceStore(store);
    return true;
  });
}

/** Approve a device (moves it out of pending). Omitted role preserves legacy owner semantics. */
export function approveDevice(deviceId: string, label?: string, role: DeviceRole = "owner"): Promise<void> {
  if (!isDeviceRole(role)) return Promise.reject(new DeviceRoleError("invalid device role"));
  return mutateDeviceStore(async () => {
    const store = await readDeviceStore();
    if (store.approved[deviceId]) throw new DeviceRoleError("device is already approved; use set_role");
    const pending = store.pending[deviceId];
    const resolvedLabel = label !== undefined
      ? sanitizeDeviceLabel(label, pending?.label || "approved device")
      : (pending?.label || "approved device");
    store.approved[deviceId] = {
      label: resolvedLabel,
      approvedAt: Date.now(),
      roleRevision: randomUUID(),
      role,
      ...(pending?.secretHash && isValidSecretHash(pending.secretHash) ? { secretHash: pending.secretHash } : {}),
    };
    delete store.pending[deviceId];
    await writeDeviceStore(store);
  });
}

/** Change an approved device's live role. Demotion takes effect on its next request. */
export function setDeviceRole(deviceId: string, role: DeviceRole): Promise<void> {
  if (!isDeviceRole(role)) return Promise.reject(new DeviceRoleError("invalid device role"));
  return mutateDeviceStore(async () => {
    const store = await readDeviceStore();
    const entry = store.approved[deviceId];
    if (!entry) throw new DeviceRoleError("device is not approved");
    if (entry.role === "owner" && role !== "owner" && ownerCount(store) <= 1) {
      throw new DeviceRoleError("at least one owner device must remain approved");
    }
    if (entry.role !== role) entry.roleRevision = randomUUID();
    entry.role = role;
    await writeDeviceStore(store);
  });
}

/** Un-trust a device (and clear any pending record for the same id). */
export function revokeDevice(deviceId: string): Promise<void> {
  return mutateDeviceStore(async () => {
    const store = await readDeviceStore();
    const approved = store.approved[deviceId];
    if (!approved && !(deviceId in store.pending)) return;
    if (approved?.role === "owner" && ownerCount(store) <= 1) {
      throw new DeviceRoleError("at least one owner device must remain approved");
    }
    delete store.approved[deviceId];
    delete store.pending[deviceId];
    await writeDeviceStore(store);
  });
}

/**
 * Record (or bump) a device that presented the right password but isn't approved.
 * Returns true if this call newly bound `secretHash` on the pending entry; never
 * overwrites an already-bound pending secret hash.
 */
export function recordPending(deviceId: string, label: string, ip: string, secretHash?: string): Promise<boolean> {
  return mutateDeviceStore(async () => {
    const store = await readDeviceStore();
    const now = Date.now();
    const safeLabel = sanitizeDeviceLabel(label, "unknown device");
    const validHash = isValidSecretHash(secretHash) ? secretHash : undefined;
    const existing = store.pending[deviceId];
    let bound = false;
    if (existing) {
      existing.lastSeen = now;
      existing.attempts += 1;
      existing.label = safeLabel || existing.label;
      existing.ip = ip;
      if (!existing.secretHash && validHash) {
        existing.secretHash = validHash;
        bound = true;
      }
    } else {
      store.pending[deviceId] = {
        label: safeLabel,
        firstSeen: now,
        lastSeen: now,
        ip,
        attempts: 1,
        ...(validHash ? { secretHash: validHash } : {}),
      };
      bound = Boolean(validHash);
    }
    const ids = Object.keys(store.pending);
    if (ids.length > MAX_PENDING) {
      ids
        .sort((a, b) => store.pending[a].lastSeen - store.pending[b].lastSeen)
        .slice(0, ids.length - MAX_PENDING)
        .forEach((id) => delete store.pending[id]);
    }
    await writeDeviceStore(store);
    return bound;
  });
}
