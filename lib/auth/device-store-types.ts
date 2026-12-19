import type { DeviceRole } from "./roles";

// Shapes shared by the device-store facade and its storage layer. Kept in
// their own module so the two never import each other, which would register
// as a structural type cycle.

export interface ApprovedDevice {
  label: string;
  approvedAt: number;
  lastSeen?: number;
  sessionsRevokedAt?: number;
  /** Rotate when privileges change, even if the previous role is later restored. */
  roleRevision?: string;
  role: DeviceRole;
  /** SHA-256 hex digest of the per-device HttpOnly secret proof cookie. */
  secretHash?: string;
}

export interface PendingDevice {
  label: string;
  firstSeen: number;
  lastSeen: number;
  ip: string;
  attempts: number;
  /** SHA-256 hex digest bound when this pending browser first attempted login. */
  secretHash?: string;
}

export interface SessionPolicy {
  scope: string;
  epoch: string;
  changedAt: number;
}

export interface DeviceStore {
  approved: Record<string, ApprovedDevice>;
  pending: Record<string, PendingDevice>;
  sessionPolicy?: SessionPolicy;
}
