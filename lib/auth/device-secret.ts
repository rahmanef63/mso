import crypto from "node:crypto";
import { constantTimeEq } from "./session";
import { isSecureRequest } from "./session-cookie";

export const MAX_DEVICE_LABEL_LEN = 80;
export const DEVICE_ID_COOKIE = "mso-device";
export const DEVICE_SECRET_COOKIE = "mso-device-secret";
export const HOST_DEVICE_SECRET_COOKIE = "__Host-mso-device-secret";
export const DEVICE_SECRET_MAX_AGE_SECONDS = 60 * 60 * 24 * 365 * 2;

const SECRET_HASH_RE = /^[a-f0-9]{64}$/;
// Strict allowlist for human-readable device labels: no shell metacharacters,
// quotes, backticks, dollar signs, redirects, pipes, or control characters.
const DISALLOWED_LABEL_CHARS = /[^a-zA-Z0-9 _./:,+\u00b7-]/g;

function replaceControlChars(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    out += code <= 0x1f || code === 0x7f ? " " : value[i];
  }
  return out;
}

/** Sanitize an untrusted device label into a safe, bounded display string. */
export function sanitizeDeviceLabel(raw: unknown, fallback = "unknown device"): string {
  if (typeof raw !== "string") return fallback;
  const cleaned = replaceControlChars(raw)
    .replace(DISALLOWED_LABEL_CHARS, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^-+/, "")
    .trim()
    .slice(0, MAX_DEVICE_LABEL_LEN)
    .trim();
  return cleaned || fallback;
}

/** Generate a 256-bit cryptographically random per-device secret proof. */
export function generateDeviceSecret(): string {
  return crypto.randomBytes(32).toString("base64url");
}

/** Hash a high-entropy per-device secret for storage in auth-devices.json. */
export function hashDeviceSecret(secret: string): string {
  return crypto.createHash("sha256").update(secret, "utf8").digest("hex");
}

export function isValidSecretHash(value: unknown): value is string {
  return typeof value === "string" && SECRET_HASH_RE.test(value);
}

export function verifyDeviceSecret(candidate: string, expectedHash: string): boolean {
  if (!candidate || candidate.length > 256 || !isValidSecretHash(expectedHash)) return false;
  return constantTimeEq(hashDeviceSecret(candidate), expectedHash);
}

export function readCookieHeaderValues(req: Request, names: readonly string[]): string[] {
  const raw = req.headers.get("cookie") ?? "";
  if (!raw) return [];
  const byName = new Map<string, string[]>();
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    if (!names.includes(name)) continue;
    const rawVal = part.slice(idx + 1).trim();
    let val = rawVal;
    try {
      val = decodeURIComponent(rawVal);
    } catch {
      /* keep raw */
    }
    const list = byName.get(name) ?? [];
    list.push(val);
    byName.set(name, list);
  }
  const ordered: string[] = [];
  for (const name of names) {
    const list = byName.get(name);
    if (list) ordered.push(...list);
  }
  return ordered;
}

export function readDeviceSecretCandidates(req: Request): string[] {
  return readCookieHeaderValues(req, [HOST_DEVICE_SECRET_COOKIE, DEVICE_SECRET_COOKIE]);
}

/**
 * True when the caller is a browser cookie client (as opposed to stateless
 * CLI/E2E fetch calls that do not send cookies back on /api/auth/login).
 */
export function isBrowserDeviceClient(req: Request): boolean {
  if (req.headers.has("sec-fetch-site")) return true;
  return readCookieHeaderValues(req, [
    DEVICE_ID_COOKIE,
    HOST_DEVICE_SECRET_COOKIE,
    DEVICE_SECRET_COOKIE,
  ]).length > 0;
}

export function deviceSecretCookieName(req: Request): string {
  return isSecureRequest(req) ? HOST_DEVICE_SECRET_COOKIE : DEVICE_SECRET_COOKIE;
}

export type DeviceSecretCookieAttrs = {
  httpOnly: true;
  secure: boolean;
  sameSite: "strict";
  path: "/";
  maxAge: number;
};

export function deviceSecretCookieAttrs(req: Request): DeviceSecretCookieAttrs {
  return {
    httpOnly: true,
    secure: isSecureRequest(req),
    sameSite: "strict",
    path: "/",
    maxAge: DEVICE_SECRET_MAX_AGE_SECONDS,
  };
}
