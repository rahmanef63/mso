import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MsoRequest } from "@/lib/http/mso-fetch";
import { MIN_SECRET_LEN } from "@/lib/auth/session";
import { hashDeviceSecret, HOST_DEVICE_SECRET_COOKIE, DEVICE_SECRET_COOKIE } from "@/lib/auth/device-secret";

const SECRET = "s".repeat(MIN_SECRET_LEN);
const PASSWORD = "correct-horse-battery";
const OWNER_ID = "a".repeat(32);
const LEGACY_ID = "b".repeat(32);
const CLI_ID = "c".repeat(32);

let tmpDir = "";

function extractCookieValue(headers: string[], name: string): string | null {
  const prefix = `${name}=`;
  const match = headers.find((h) => h.startsWith(prefix));
  if (!match) return null;
  return match.slice(prefix.length).split(";")[0] ?? null;
}

async function loadModules() {
  vi.resetModules();
  vi.stubEnv("OS_SESSION_SECRET", SECRET);
  vi.stubEnv("OS_LOGIN_PASSWORD", PASSWORD);
  vi.stubEnv("NEXT_PUBLIC_OS_DEMO", "0");
  vi.stubEnv("OS_DEVICE_STORE", path.join(tmpDir, "auth-devices.json"));
  vi.doMock("@/lib/host/audit-api", () => ({ audit: vi.fn() }));
  const login = await import("./route");
  const store = await import("@/lib/auth/device-store");
  return { POST: login.POST, store };
}

function loginReq(
  body: Record<string, unknown>,
  opts?: { url?: string; headers?: Record<string, string> },
): MsoRequest {
  return new MsoRequest(opts?.url ?? "https://mso.example.com/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json", ...(opts?.headers ?? {}) },
    body: JSON.stringify(body),
  });
}

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "mso-login-hardening-"));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(tmpDir, { recursive: true, force: true });
});

describe("login hardening — H2, M14, L7", () => {
  it("H2: sanitizes shell injection payloads in deviceLabel before storing pending", async () => {
    const { POST, store } = await loadModules();
    const res = await POST(
      loginReq(
        { password: PASSWORD, deviceId: OWNER_ID, deviceLabel: "$(touch /tmp/pwned) `id`; 'evil'" },
        { headers: { "sec-fetch-site": "same-origin" } },
      ),
    );
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toBe("device_pending");
    expect(json.label).not.toMatch(/[$`';()]/);
    const devices = await store.listDevices();
    expect(devices.pending[OWNER_ID]?.label).toBe(json.label);
  });

  it("M14: binds HttpOnly per-device secret on pending browser login and blocks Owner impersonation", async () => {
    const { POST, store } = await loadModules();

    // 1. Owner browser enrolls (pending) -> receives __Host-mso-device-secret HttpOnly cookie
    const pendingRes = await POST(
      loginReq(
        { password: PASSWORD, deviceId: OWNER_ID, deviceLabel: "Owner Laptop" },
        { headers: { "sec-fetch-site": "same-origin" } },
      ),
    );
    expect(pendingRes.status).toBe(403);
    const setCookies = pendingRes.headers.getSetCookie();
    const secretHeader = setCookies.find((c) => c.startsWith(`${HOST_DEVICE_SECRET_COOKIE}=`));
    expect(secretHeader).toBeDefined();
    expect(secretHeader).toContain("HttpOnly");
    expect(secretHeader).toContain("Secure");
    expect(secretHeader?.toLowerCase()).toContain("samesite=strict");
    const ownerSecret = extractCookieValue(setCookies, HOST_DEVICE_SECRET_COOKIE)!;
    expect(ownerSecret.length).toBeGreaterThanOrEqual(42);

    // 2. Attacker retries pending with same deviceId (no secret cookie) -> cannot overwrite hash
    const hijackPending = await POST(
      loginReq(
        { password: PASSWORD, deviceId: OWNER_ID, deviceLabel: "Attacker" },
        { headers: { "sec-fetch-site": "same-origin" } },
      ),
    );
    expect(hijackPending.status).toBe(403);
    expect(hijackPending.headers.getSetCookie()).toEqual([]);
    const beforeApprove = await store.listDevices();
    expect(beforeApprove.pending[OWNER_ID]?.secretHash).toBe(hashDeviceSecret(ownerSecret));

    // 3. Owner approves device -> secretHash moves to approved entry
    await store.approveDevice(OWNER_ID, "Owner Laptop", "owner");
    const approved = await store.getApprovedDevice(OWNER_ID);
    expect(approved?.secretHash).toBe(hashDeviceSecret(ownerSecret));

    // 4. Viewer with shared password + Owner deviceId (browser with wrong cookie OR bare curl) is BLOCKED
    const spoofBrowser = await POST(
      loginReq(
        { password: PASSWORD, deviceId: OWNER_ID, deviceLabel: "Viewer" },
        { headers: { "sec-fetch-site": "same-origin", cookie: `${HOST_DEVICE_SECRET_COOKIE}=wrong-secret` } },
      ),
    );
    expect(spoofBrowser.status).toBe(403);
    expect(await spoofBrowser.json()).toEqual({ error: "device_secret_mismatch" });
    expect(spoofBrowser.headers.getSetCookie()).toEqual([]);

    const spoofCurl = await POST(
      loginReq({ password: PASSWORD, deviceId: OWNER_ID, deviceLabel: "curl" }),
    );
    expect(spoofCurl.status).toBe(403);
    expect(await spoofCurl.json()).toEqual({ error: "device_secret_mismatch" });
    expect(spoofCurl.headers.getSetCookie()).toEqual([]);

    // 5. Real Owner browser with matching HttpOnly device secret cookie succeeds + gets __Host-session
    const okRes = await POST(
      loginReq(
        { password: PASSWORD, deviceId: OWNER_ID, deviceLabel: "Owner Laptop" },
        { headers: { "sec-fetch-site": "same-origin", cookie: `${HOST_DEVICE_SECRET_COOKIE}=${ownerSecret}` } },
      ),
    );
    expect(okRes.status).toBe(200);
    const okCookies = okRes.headers.getSetCookie();
    expect(okCookies.some((c) => c.startsWith("__Host-session=") && c.includes("HttpOnly") && c.includes("Secure"))).toBe(true);
  });

  it("M14: migrates legacy approved browser device on first login and upgrades HTTP secret cookie on HTTPS", async () => {
    const { POST, store } = await loadModules();
    await store.approveDevice(LEGACY_ID, "Legacy Owner", "owner");
    expect((await store.getApprovedDevice(LEGACY_ID))?.secretHash).toBeUndefined();

    // First browser login over HTTP loopback binds a fresh secret + sets non-__Host- cookie
    const first = await POST(
      loginReq(
        { password: PASSWORD, deviceId: LEGACY_ID, deviceLabel: "Legacy Owner" },
        {
          url: "http://127.0.0.1:4005/api/auth/login",
          headers: { host: "127.0.0.1:4005", "sec-fetch-site": "same-origin" },
        },
      ),
    );
    expect(first.status).toBe(200);
    const firstCookies = first.headers.getSetCookie();
    expect(firstCookies.some((c) => c.startsWith("session=") && !c.includes("Secure"))).toBe(true);
    const boundSecret = extractCookieValue(firstCookies, DEVICE_SECRET_COOKIE)!;
    expect(boundSecret.length).toBeGreaterThanOrEqual(42);
    expect((await store.getApprovedDevice(LEGACY_ID))?.secretHash).toBe(hashDeviceSecret(boundSecret));

    // Impersonation without the bound secret now fails
    const imposter = await POST(loginReq({ password: PASSWORD, deviceId: LEGACY_ID }));
    expect(imposter.status).toBe(403);
    expect(await imposter.json()).toEqual({ error: "device_secret_mismatch" });

    // Upgrading to HTTPS with legacy mso-device-secret upgrades the cookie to __Host-mso-device-secret
    const upgraded = await POST(
      loginReq(
        { password: PASSWORD, deviceId: LEGACY_ID },
        { headers: { "sec-fetch-site": "same-origin", cookie: `${DEVICE_SECRET_COOKIE}=${boundSecret}` } },
      ),
    );
    expect(upgraded.status).toBe(200);
    expect(extractCookieValue(upgraded.headers.getSetCookie(), HOST_DEVICE_SECRET_COOKIE)).toBe(boundSecret);
  });

  it("M14: preserves stateless CLI login when no secretHash is bound and supports opt-in body deviceSecret", async () => {
    const { POST, store } = await loadModules();
    await store.approveDevice(CLI_ID, "mso cli", "owner");

    // Stateless CLI login without browser headers keeps working
    const cli1 = await POST(loginReq({ password: PASSWORD, deviceId: CLI_ID, deviceLabel: "mso cli" }));
    expect(cli1.status).toBe(200);
    expect((await store.getApprovedDevice(CLI_ID))?.secretHash).toBeUndefined();

    // Opt-in body deviceSecret binds and then requires matching secret
    const optSecret = "x".repeat(32);
    const cli2 = await POST(loginReq({ password: PASSWORD, deviceId: CLI_ID, deviceSecret: optSecret }));
    expect(cli2.status).toBe(200);
    expect((await store.getApprovedDevice(CLI_ID))?.secretHash).toBe(hashDeviceSecret(optSecret));

    const cliNoSecret = await POST(loginReq({ password: PASSWORD, deviceId: CLI_ID }));
    expect(cliNoSecret.status).toBe(403);
    const cliWithSecret = await POST(loginReq({ password: PASSWORD, deviceId: CLI_ID, deviceSecret: optSecret }));
    expect(cliWithSecret.status).toBe(200);
  });
});
