import { readRequestJson, RequestBodyError } from "@/lib/security/request-body";
import { NextRequest, NextResponse } from "next/server";
import { constantTimeEq, MAX_COMPARE_BYTES, MIN_SECRET_LEN, signSession, type SessionPayload } from "@/lib/auth/session";
import {
  configuredSessionCookieScope,
  isSecureRequest,
  sessionCookieAttrs,
  sessionCookieName,
} from "@/lib/auth/session-cookie";
import {
  bindApprovedDeviceSecret,
  currentSessionPolicy,
  getApprovedDevice,
  isValidDeviceId,
  recordPending,
  touchApproved,
} from "@/lib/auth/device-store";
import {
  deviceSecretCookieAttrs,
  deviceSecretCookieName,
  generateDeviceSecret,
  hashDeviceSecret,
  HOST_DEVICE_SECRET_COOKIE,
  isBrowserDeviceClient,
  readCookieHeaderValues,
  readDeviceSecretCandidates,
  sanitizeDeviceLabel,
  verifyDeviceSecret,
} from "@/lib/auth/device-secret";
import { audit } from "@/lib/host/audit-api";
import { IS_DEMO } from "@/lib/demo";
import { clientIp } from "@/lib/host/request-ip";


// Password + device-approval + per-device HttpOnly secret login for the VPS control plane.
//   gate 1 = shared password (OS_LOGIN_PASSWORD)
//   gate 2 = device id pre-approved in the device store
//   gate 3 = per-device cryptographic secret bound via HttpOnly cookie (prevents
//            deviceId + shared-password impersonation of an Owner/Operator device)
// Correct password on an un-approved device -> recorded pending, 403, NO session cookie.

const MAX_ATTEMPTS = 5;
const WINDOW_MS = 60_000;
const MAX_TRACKED_IPS = 1024;
const GLOBAL_MAX_ATTEMPTS = 30;

const rateLimitMap = new Map<string, { count: number; reset_at: number }>();
let globalWindowStart = Date.now();
let globalAttempts = 0;

function rateLimited(ip: string): boolean {
  const now = Date.now();
  if (now - globalWindowStart > WINDOW_MS) {
    globalWindowStart = now;
    globalAttempts = 0;
  }

  if (rateLimitMap.size > MAX_TRACKED_IPS) {
    for (const [k, v] of rateLimitMap) if (now > v.reset_at) rateLimitMap.delete(k);
    if (rateLimitMap.size > MAX_TRACKED_IPS) rateLimitMap.clear();
  }
  const entry = rateLimitMap.get(ip);
  const live = entry && now <= entry.reset_at;
  if (live && entry.count >= MAX_ATTEMPTS) return true;

  if (globalAttempts >= GLOBAL_MAX_ATTEMPTS) return true;
  globalAttempts += 1;

  if (!live) {
    rateLimitMap.set(ip, { count: 1, reset_at: now + WINDOW_MS });
    return false;
  }
  entry.count += 1;
  return false;
}

export async function handlePostLogin(req: NextRequest): Promise<Response> {
  if (IS_DEMO) {
    return NextResponse.json({ error: "login_disabled_in_demo" }, { status: 403 });
  }

  const sessionSecret = process.env.OS_SESSION_SECRET ?? "";
  const password = process.env.OS_LOGIN_PASSWORD ?? "";
  // Signing key must be strong and the configured login secret must fit the
  // fixed-width comparator. Fail closed on an unusable server configuration.
  if (
    sessionSecret.length < MIN_SECRET_LEN ||
    password.length < 6 ||
    Buffer.byteLength(password, "utf8") > MAX_COMPARE_BYTES
  ) {
    return NextResponse.json({ error: "not_configured" }, { status: 500 });
  }

  const ip = clientIp(req);
  if (rateLimited(ip)) {
    audit({ action: "auth.ratelimited", ip, ok: false });
    return NextResponse.json({ error: "Too many attempts, try again later" }, { status: 429 });
  }

  let body: Record<string, unknown>;
  try {
    body = await readRequestJson(req, 16 * 1024);
  } catch (error) {
    return NextResponse.json({ error: "Invalid request body" }, { status: error instanceof RequestBodyError ? error.status : 400 });
  }

  const { password: provided, deviceId } = body;
  if (
    typeof provided !== "string" ||
    provided.length === 0 ||
    Buffer.byteLength(provided, "utf8") > MAX_COMPARE_BYTES
  ) {
    return NextResponse.json({ error: "bad_password" }, { status: 401 });
  }
  if (!isValidDeviceId(deviceId)) {
    return NextResponse.json({ error: "Missing or invalid device id" }, { status: 400 });
  }
  const label = sanitizeDeviceLabel(body.deviceLabel, "unknown device");

  // Length-safe fixed-width comparison; no reusable password hash is created.
  if (!constantTimeEq(password, provided)) {
    audit({ action: "auth.denied", actor: deviceId, ip, ok: false, detail: "bad password" });
    return NextResponse.json({ error: "bad_password" }, { status: 401 });
  }

  const browserClient = isBrowserDeviceClient(req);
  const cookieSecrets = readDeviceSecretCandidates(req);
  const bodySecret =
    typeof body.deviceSecret === "string" && body.deviceSecret.length >= 24 && body.deviceSecret.length <= 256
      ? body.deviceSecret
      : null;
  const presentedSecrets = bodySecret ? [...cookieSecrets, bodySecret] : cookieSecrets;

  const approved = await getApprovedDevice(deviceId);
  if (!approved) {
    const enrollSecret = bodySecret ?? (browserClient ? generateDeviceSecret() : null);
    const secretHash = enrollSecret ? hashDeviceSecret(enrollSecret) : undefined;
    const bound = await recordPending(deviceId, label, ip, secretHash);
    audit({ action: "auth.pending", actor: deviceId, ip, ok: false, detail: label });
    const pendingRes = NextResponse.json({ error: "device_pending", deviceId, label }, { status: 403 });
    if (bound === true && browserClient && enrollSecret) {
      pendingRes.cookies.set(deviceSecretCookieName(req), enrollSecret, deviceSecretCookieAttrs(req));
    }
    return pendingRes;
  }

  let cookieSecretToSet: string | null = null;
  if (approved.secretHash) {
    const matched = presentedSecrets.find((candidate) => verifyDeviceSecret(candidate, approved.secretHash!));
    if (!matched) {
      audit({ action: "auth.denied", actor: deviceId, ip, ok: false, detail: "device secret mismatch" });
      return NextResponse.json({ error: "device_secret_mismatch" }, { status: 403 });
    }
    // Upgrade legacy non-__Host- device secret cookie on Secure origins.
    if (browserClient && isSecureRequest(req)) {
      const hostSecrets = readCookieHeaderValues(req, [HOST_DEVICE_SECRET_COOKIE]);
      if (!hostSecrets.some((candidate) => verifyDeviceSecret(candidate, approved.secretHash!))) {
        cookieSecretToSet = matched;
      }
    }
  } else if (browserClient || bodySecret) {
    // Legacy approved device without a stored secret hash: bind on first verified
    // browser (or opt-in bodySecret) login so knowing deviceId + password alone
    // can no longer impersonate this device afterward.
    const freshSecret = bodySecret ?? generateDeviceSecret();
    const freshHash = hashDeviceSecret(freshSecret);
    const bound = await bindApprovedDeviceSecret(deviceId, freshHash);
    if (bound) {
      if (browserClient) cookieSecretToSet = freshSecret;
    } else {
      // Another login bound a secret or revoked the device concurrently; fail closed.
      const latest = await getApprovedDevice(deviceId);
      if (!latest) {
        audit({ action: "auth.denied", actor: deviceId, ip, ok: false, detail: "device revoked" });
        return NextResponse.json({ error: "device_pending", deviceId, label }, { status: 403 });
      }
      if (latest.secretHash && !presentedSecrets.some((c) => verifyDeviceSecret(c, latest.secretHash!))) {
        audit({ action: "auth.denied", actor: deviceId, ip, ok: false, detail: "device secret mismatch" });
        return NextResponse.json({ error: "device_secret_mismatch" }, { status: 403 });
      }
    }
  }

  await touchApproved(deviceId);
  audit({ action: "auth.login", actor: deviceId, ip, ok: true });

  // Guard the env parse: NaN here would mint a cookie that NEVER expires
  // (NaN <= Date.now() is false in verifySession) — fail back to 24h instead.
  const parsedHours = parseInt(process.env.SESSION_EXPIRY_HOURS ?? "24", 10);
  const hours = Number.isFinite(parsedHours) && parsedHours > 0 ? parsedHours : 24;
  const now = Date.now();
  const policy = await currentSessionPolicy(configuredSessionCookieScope());
  const payload: SessionPayload = {
    issued_at: now,
    expires_at: now + hours * 3600 * 1000,
    device_id: deviceId,
    cookie_scope: policy.scope,
    cookie_epoch: policy.epoch,
  };
  const res = NextResponse.json({ success: true });
  // Attributes and cookie name (`__Host-session` over Secure/HTTPS, `session` on
  // plain HTTP loopback) come from one helper shared with logout.
  res.cookies.set(sessionCookieName(req), signSession(payload, sessionSecret), sessionCookieAttrs(req, hours * 3600));
  if (cookieSecretToSet) {
    res.cookies.set(deviceSecretCookieName(req), cookieSecretToSet, deviceSecretCookieAttrs(req));
  }
  return res;
}
