import { beforeEach, describe, expect, it, vi } from "vitest";
import { AgentProfileError } from "@/lib/agent/profile-schema";

const mock = vi.hoisted(() => ({ auth: vi.fn(), live: vi.fn(), access: vi.fn(), change: vi.fn(), limited: vi.fn() }));
vi.mock("@/lib/auth/require-session", () => ({ getSessionContext: mock.auth }));
vi.mock("@/lib/auth/live-authorization", () => ({ liveSessionAuthorized: mock.live }));
vi.mock("@/lib/agent/browser-session", () => ({ browserAccess: mock.access, changeBrowserAccess: mock.change }));
vi.mock("@/lib/host/rate-limit", () => ({ rateLimited: mock.limited }));
const { GET, POST } = await import("./route");

const owner = { session: { device_id: "aaaaaaaaaaaaaaaa" }, role: "owner" };
const request = (body: unknown) => new Request("https://mso.invalid/api/v1/agent-profiles/browser", { method: "POST", body: JSON.stringify(body) });
beforeEach(() => {
  Object.values(mock).forEach((fn) => fn.mockReset());
  mock.auth.mockResolvedValue(owner); mock.live.mockResolvedValue(true); mock.limited.mockReturnValue(false);
  mock.access.mockResolvedValue({ available: true, grants: [] });
});

describe("agent browser access route", () => {
  it.each([[null, 401], [{ ...owner, role: "operator" }, 403], [{ ...owner, role: "viewer" }, 403]])("refuses anyone but a live owner: %j", async (context, status) => {
    mock.auth.mockResolvedValue(context);
    expect((await GET()).status).toBe(status);
    expect((await POST(request({ action: "revoke", grantId: "x" }))).status).toBe(status);
    expect(mock.change).not.toHaveBeenCalled(); expect(mock.access).not.toHaveBeenCalled();
  });
  it("refuses a revoked owner session", async () => {
    mock.live.mockResolvedValue(false);
    expect((await POST(request({ action: "grant" }))).status).toBe(403);
  });
  it("uses the session's own device and returns the new state", async () => {
    const response = await POST(request({ action: "grant", profileId: "p" }));
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ available: true, grants: [] });
    expect(mock.change).toHaveBeenCalledWith("web:aaaaaaaaaaaaaaaa", { action: "grant", profileId: "p" });
  });
  it("limits new grants but never a stop", async () => {
    mock.limited.mockReturnValue(true);
    expect((await POST(request({ action: "grant" }))).status).toBe(429);
    expect((await POST(request({ action: "revoke", grantId: "x" }))).status).toBe(200);
  });
  it("names expected refusals and hides unexpected errors", async () => {
    mock.change.mockRejectedValueOnce(new AgentProfileError("browser_grant_revoked", 409));
    expect(await (await POST(request({ action: "resume", grantId: "x" }))).json()).toEqual({ error: "browser_grant_revoked" });
    mock.change.mockRejectedValueOnce(new Error("/private/path"));
    const response = await POST(request({ action: "resume", grantId: "x" }));
    expect(response.status).toBe(500); expect(await response.json()).toEqual({ error: "browser_access_unavailable" });
  });
});
