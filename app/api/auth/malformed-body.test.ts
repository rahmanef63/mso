import { beforeEach, describe, expect, it, vi } from "vitest";
import { MsoRequest } from "@/lib/http/mso-fetch";

// `null`, a number or an array is valid JSON. An owner tool that sends one must get a
// 400, not an unhandled TypeError that is audited as a framework error and answered 500.
const mocks = vi.hoisted(() => ({ rotate: vi.fn(), approve: vi.fn(), profile: vi.fn(), start: vi.fn() }));
vi.mock("@/lib/auth/require-session", () => ({
  requireSession: vi.fn(async () => true),
  getSessionContext: vi.fn(async () => ({ session: { device_id: "b".repeat(32) }, device: {}, role: "owner" })),
}));
vi.mock("@/lib/auth/login-password", () => ({ rotateLoginPassword: mocks.rotate, LoginPasswordError: class extends Error {} }));
vi.mock("@/lib/auth/device-store", () => ({ approveDevice: mocks.approve, isValidDeviceId: () => true }));
vi.mock("@/lib/auth/account-profile", () => ({ writeAccountProfile: mocks.profile, AccountProfileError: class extends Error {} }));
vi.mock("@/lib/ai/oauth/codex", () => ({ codexStart: mocks.start, CODEX: {} }));
vi.mock("@/lib/camoufox/service", () => ({ terminateCamoufoxSessions: vi.fn() }));
vi.mock("@/lib/host/audit-api", () => ({ audit: vi.fn(async () => {}) }));

const request = (path: string, body: string) =>
  new MsoRequest(`https://mso.example${path}`, { method: "POST", headers: { "content-type": "application/json" }, body });

const routes: Record<string, (body: string) => Promise<Response>> = {
  devices: async (body) => (await import("./devices/route")).POST(request("/api/auth/devices", body)),
  password: async (body) => (await import("./password/route")).POST(request("/api/auth/password", body)),
  account: async (body) => (await import("./account/route")).POST(request("/api/auth/account", body)),
  oauth: async (body) => (await import("../oauth/[provider]/route")).POST(
    request("/api/oauth/openai", body), { params: Promise.resolve({ provider: "openai" }) }),
};

beforeEach(() => vi.clearAllMocks());

describe("owner auth routes reject non-object JSON", () => {
  it.each(Object.keys(routes).flatMap((name) => ["null", "[]", "7", "{"].map((body) => [name, body])))(
    "%s answers 400 to %s", async (name, body) => {
      expect((await routes[name](body)).status).toBe(400);
      for (const mock of Object.values(mocks)) expect(mock).not.toHaveBeenCalled();
    },
  );
});

describe("DELETE /api/config", () => {
  it.each(["../openai", "OpenAI", "__proto__"])("answers 400 to provider %s", async (provider) => {
    const { DELETE } = await import("../config/route");
    const url = `https://mso.example/api/config?provider=${encodeURIComponent(provider)}`;
    expect((await DELETE(new MsoRequest(url, { method: "DELETE" }))).status).toBe(400);
  });
});
