// What the browser actually receives from /api/auth/login and /api/auth/logout,
// in both cookie configurations. The Domain is the difference between the framed
// managed-app hosts being authenticated and 401-ing on every request, and a
// clear that misses the Domain is a logout that does not log out — so the wire
// bytes are asserted here, not just the helper's return value.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MIN_SECRET_LEN } from "@/lib/auth/session";

vi.mock("@/lib/host/audit-api", () => ({ audit: vi.fn() }));
vi.mock("@/lib/auth/device-store", () => ({
  currentSessionPolicy: async (scope: string) => ({ scope, epoch: "epoch-0000000000000000", changedAt: 1 }),
  isValidDeviceId: (id: unknown) => typeof id === "string" && /^[a-f0-9-]{16,128}$/i.test(id),
  getApprovedDevice: async () => ({ label: "test", approvedAt: 1, role: "owner" as const }),
  bindApprovedDeviceSecret: async () => true,
  isApproved: async () => true,
  recordPending: async () => false,
  touchApproved: async () => {},
}));
// require-session itself stays REAL so the asserted cookie name is the shipped
// constant; only its next/headers dependency (needs a request scope) is stubbed.
vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [] }) }));


const DEVICE = "a".repeat(32);
const PASSWORD = "correct-horse";

const loginReq = (host: string) =>
  new Request("http://internal/api/auth/login", {
    method: "POST",
    headers: { host, "content-type": "application/json" },
    body: JSON.stringify({ password: PASSWORD, deviceId: DEVICE, deviceLabel: "test" }),
  });

async function login(host = "mso.example.com"): Promise<string[]> {
  const { POST } = await import("./login/route");
  const res = await POST(loginReq(host) as never);
  expect(res.status).toBe(200);
  return res.headers.getSetCookie();
}

async function logout(host = "mso.example.com"): Promise<string[]> {
  await registerCookieReader();
  const { POST } = await import("./logout/route");
  const res = await POST(new Request("http://internal/api/auth/logout", { method: "POST", headers: { host } }));
  return res.headers.getSetCookie();
}

beforeEach(() => {
  process.env.OS_SESSION_SECRET = "s".repeat(MIN_SECRET_LEN);
  process.env.OS_LOGIN_PASSWORD = PASSWORD;
  process.env.SESSION_EXPIRY_HOURS = "24";
  // The login limiter is module state; each rate window allows 5 per IP and this
  // suite stays well under it.
  vi.resetModules();
});

// `lib/` no longer imports next/headers; instrumentation.ts registers the reader at boot.
// Registration must happen AFTER vi.resetModules(), which is why it lives here and not at
// module scope, and it exercises the same seam production uses.
async function registerCookieReader(): Promise<void> {
  const { registerSessionCookieReader, readSessionCookiesFromStore } = await import("@/lib/auth/require-session");
  registerSessionCookieReader(async () => {
    const { cookies } = await import("next/headers");
    return readSessionCookiesFromStore(await cookies());
  });
}

afterEach(() => {
  delete process.env.OS_SESSION_COOKIE_DOMAIN;
});

describe("session cookie on the wire — host-only (default)", () => {
  it("login sets __Host-session with Secure, Path=/, and no Domain on HTTPS/public hosts", async () => {
    const [cookie, ...rest] = await login();
    expect(rest).toEqual([]);
    expect(cookie).toMatch(/^__Host-session=[\w-]+\.[\w-]+;/);
    expect(cookie).toContain("Path=/");
    expect(cookie).toContain("Max-Age=86400");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie.toLowerCase()).toContain("samesite=strict");
    expect(cookie.toLowerCase()).not.toContain("domain=");
  });

  it("logout clears both __Host-session and legacy host-only session without Domain", async () => {
    const cookies = await logout();
    expect(cookies).toHaveLength(2);
    expect(cookies.find((c) => c.startsWith("__Host-session=;"))).toContain("Max-Age=0");
    expect(cookies.find((c) => c.startsWith("session=;"))).toContain("Max-Age=0");
    for (const cookie of cookies) {
      expect(cookie.toLowerCase()).not.toContain("domain=");
      expect(cookie).toContain("HttpOnly");
      expect(cookie).toContain("Secure");
    }
  });
});

describe("session cookie on the wire — OS_SESSION_COOKIE_DOMAIN set", () => {
  beforeEach(() => {
    process.env.OS_SESSION_COOKIE_DOMAIN = "mso.example.com";
  });

  it("login stays host-only __Host-session even with a legacy Domain configured", async () => {
    const [cookie] = await login();
    expect(cookie).toMatch(/^__Host-session=[\w-]+\.[\w-]+;/);
    expect(cookie.toLowerCase()).not.toContain("domain=");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie.toLowerCase()).toContain("samesite=strict");
  });

  it("logout clears __Host-session, host-only session, and legacy domain cookie", async () => {
    const cookies = await logout();
    expect(cookies).toHaveLength(3);
    const hostPrefixed = cookies.find((c) => c.startsWith("__Host-session=;"));
    const withDomain = cookies.find((c) => c.includes("Domain=mso.example.com"));
    const hostOnly = cookies.find((c) => c.startsWith("session=;") && !c.toLowerCase().includes("domain="));
    expect(hostPrefixed).toContain("Max-Age=0");
    expect(withDomain).toContain("Max-Age=0");
    expect(hostOnly).toContain("Max-Age=0");
    // All must stay HttpOnly+Secure over HTTPS so browsers never refuse the clear.
    for (const cookie of cookies) {
      expect(cookie).toContain("HttpOnly");
      expect(cookie).toContain("Secure");
    }
  });

  it("falls back to non-Secure host-only session on plain HTTP loopback", async () => {
    // Direct loopback HTTP cannot accept `__Host-` cookies without Secure.
    const [cookie] = await login("127.0.0.1");
    expect(cookie).toMatch(/^session=[\w-]+\.[\w-]+;/);
    expect(cookie.toLowerCase()).not.toContain("domain=");
    expect(cookie).not.toContain("Secure");
    const cleared = await logout("127.0.0.1");
    expect(cleared).toHaveLength(2);
    expect(cleared.every((c) => !c.toLowerCase().includes("domain="))).toBe(true);
  });
});
