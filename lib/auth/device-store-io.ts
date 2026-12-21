import { expandOwnerStorePath } from "@/lib/owner-store-path.js";
import { promises as fs } from "fs";
import os from "os";
import path from "path";
import { withSecurityStoreLock } from "@/lib/security-store-lock";
import { storedDeviceRole } from "./roles";
import { isValidSecretHash, sanitizeDeviceLabel } from "./device-secret";
import type { ApprovedDevice, DeviceStore, PendingDevice, SessionPolicy } from "./device-store-types";

// Durable storage and normalization for the device allowlist. Kept out of
// device-store.ts so the security-decision surface stays inside the file-size
// budget; this module owns file I/O, migration and the cross-process lock.

export const MAX_PENDING = 50;

// mso runs as a host process (the deploy user's systemd service) → write our
// own file, no agent round-trip. Override with OS_DEVICE_STORE.
const STORE_PATH =
  expandOwnerStorePath(process.env.OS_DEVICE_STORE ?? path.join(os.homedir(), ".mso", "auth-devices.json"));

// Device ids are client-generated 128-bit+ hex/uuid.
const DEVICE_ID_RE = /^[a-f0-9-]{16,128}$/i;
const COOKIE_SCOPE_RE = /^(?:host|domain:[a-z0-9.-]{1,253})$/;

export function isValidDeviceId(id: unknown): id is string {
  return typeof id === "string" && DEVICE_ID_RE.test(id);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteTime(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function normalizeApproved(raw: unknown): Record<string, ApprovedDevice> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, ApprovedDevice> = {};
  for (const [id, value] of Object.entries(raw)) {
    if (!isValidDeviceId(id) || !value || typeof value !== "object" || Array.isArray(value)) continue;
    const row = value as Record<string, unknown>;
    out[id] = {
      label: sanitizeDeviceLabel(row.label, "approved device"),
      approvedAt: finiteTime(row.approvedAt, 0),
      ...(typeof row.sessionsRevokedAt === "number" && Number.isFinite(row.sessionsRevokedAt) ? { sessionsRevokedAt: row.sessionsRevokedAt } : {}),
      ...(typeof row.lastSeen === "number" && Number.isFinite(row.lastSeen) ? { lastSeen: row.lastSeen } : {}),
      ...(isValidSecretHash(row.secretHash) ? { secretHash: row.secretHash } : {}),
      // Stores written before delegated roles had no role field. Preserve their
      // historical full access, while malformed future values fail down to viewer.
      role: storedDeviceRole(row.role),
      ...(typeof row.roleRevision === "string" && /^[a-f0-9-]{36}$/.test(row.roleRevision) ? { roleRevision: row.roleRevision } : {}),
    };
  }
  return out;
}

function normalizePending(raw: unknown): Record<string, PendingDevice> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, PendingDevice> = {};
  for (const [id, value] of Object.entries(raw)) {
    if (!isValidDeviceId(id) || !value || typeof value !== "object" || Array.isArray(value)) continue;
    const row = value as Record<string, unknown>;
    out[id] = {
      label: sanitizeDeviceLabel(row.label, "unknown device"),
      firstSeen: finiteTime(row.firstSeen, Date.now()),
      lastSeen: finiteTime(row.lastSeen, Date.now()),
      ip: typeof row.ip === "string" ? row.ip.slice(0, 120) : "unknown",
      attempts: Math.max(1, Math.floor(finiteTime(row.attempts, 1))),
      ...(isValidSecretHash(row.secretHash) ? { secretHash: row.secretHash } : {}),
    };
  }
  return out;
}

function normalizeSessionPolicy(raw: unknown): SessionPolicy | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const row = raw as Record<string, unknown>;
  if (typeof row.scope !== "string" || !COOKIE_SCOPE_RE.test(row.scope)) return undefined;
  if (typeof row.epoch !== "string" || row.epoch.length < 16 || row.epoch.length > 128) return undefined;
  if (typeof row.changedAt !== "number" || !Number.isFinite(row.changedAt) || row.changedAt < 0) return undefined;
  return { scope: row.scope, epoch: row.epoch, changedAt: row.changedAt };
}

// "No file yet" is the ONLY failure that may look like an empty store. Anything else
// — corrupt JSON, EACCES, EIO — must throw. A normalized read also migrates legacy
// role-less entries in memory; the next legitimate mutation persists the role field.
export async function readDeviceStore(): Promise<DeviceStore> {
  let raw: string;
  try {
    raw = await fs.readFile(STORE_PATH, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { approved: {}, pending: {} };
    throw e;
  }
  const parsed: unknown = JSON.parse(raw);
  if (!isRecord(parsed) || [parsed.approved, parsed.pending].some((map) => map !== undefined && !isRecord(map))) {
    // Valid JSON of the wrong shape would normalize to an empty allowlist, and the
    // next pending login would persist that emptiness over every approval.
    throw new Error("device store is corrupt");
  }
  const sessionPolicy = normalizeSessionPolicy(parsed.sessionPolicy);
  return {
    approved: normalizeApproved(parsed.approved),
    pending: normalizePending(parsed.pending),
    ...(sessionPolicy ? { sessionPolicy } : {}),
  };
}

export async function writeDeviceStore(store: DeviceStore): Promise<void> {
  await fs.mkdir(path.dirname(STORE_PATH), { recursive: true, mode: 0o700 });
  const tmp = `${STORE_PATH}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(store, null, 2), { encoding: "utf8", mode: 0o600 });
  await fs.rename(tmp, STORE_PATH);
}

// Approval/revocation and session-policy rotation are security decisions, so serialize
// the entire read-modify-write transaction. A plain atomic rename is not enough.
let mutationChain: Promise<unknown> = Promise.resolve();
export function mutateDeviceStore<T>(fn: () => Promise<T>): Promise<T> {
  const locked = () => withSecurityStoreLock(STORE_PATH, fn);
  const run = mutationChain.then(locked, locked);
  mutationChain = run.then(() => undefined, () => undefined);
  return run;
}
