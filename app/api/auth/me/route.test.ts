import { statSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@/lib/auth/require-session";

const mocks = vi.hoisted(() => ({
  getSessionContext: vi.fn(async (): Promise<SessionContext | null> => null),
}));

vi.mock("@/lib/auth/require-session", () => ({
  getSessionContext: mocks.getSessionContext,
}));

import { fileView } from "@/lib/host/native-file-grant";
import { GET } from "./route";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getSessionContext.mockResolvedValue(null);
});

describe("GET /api/auth/me — live shell authorization probe", () => {
  it("returns authenticated: false and null fields when no session exists", async () => {
    // Shell boots against this unauthenticated state; returning 401 or throwing breaks startup.
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({
      authenticated: false,
      deviceId: null,
      deviceLabel: null,
      role: null,
    });
  });

  it("returns authenticated: true with owner role and device information", async () => {
    mocks.getSessionContext.mockResolvedValue({
      session: {
        device_id: "dev-owner-001",
        issued_at: 1000,
        expires_at: 2000,
        cookie_scope: "host",
        cookie_epoch: "epoch-0000000000000000",
      },
      device: {
        label: "Primary Laptop",
        approvedAt: 1000,
        role: "owner",
      },
      role: "owner",
    });

    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({
      authenticated: true,
      deviceId: "dev-owner-001",
      deviceLabel: "Primary Laptop",
      role: "owner",
    });
  });

  it("reflects operator role when session has operator permissions", async () => {
    mocks.getSessionContext.mockResolvedValue({
      session: {
        device_id: "dev-op-002",
        issued_at: 1000,
        expires_at: 2000,
        cookie_scope: "host",
        cookie_epoch: "epoch-0000000000000000",
      },
      device: {
        label: "Operator Terminal",
        approvedAt: 1000,
        role: "operator",
      },
      role: "operator",
    });

    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      authenticated: true,
      role: "operator",
    });
  });

  it("reflects viewer role when session has viewer permissions", async () => {
    mocks.getSessionContext.mockResolvedValue({
      session: {
        device_id: "dev-view-003",
        issued_at: 1000,
        expires_at: 2000,
        cookie_scope: "host",
        cookie_epoch: "epoch-0000000000000000",
      },
      device: {
        label: "Observer Screen",
        approvedAt: 1000,
        role: "viewer",
      },
      role: "viewer",
    });

    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      authenticated: true,
      role: "viewer",
    });
  });
});

describe("Native authorization", () => {
  function probe(route: string) {
    return GET(new Request("http://localhost/api/auth/me", {
      headers: { "X-MSO-Native-Route": route, "X-MSO-Native-Authorized": route },
    }));
  }

  const viewer: SessionContext = {
    role: "viewer",
    device: { label: "Test", approvedAt: 1, role: "viewer" },
    session: {
      device_id: "dev-view-003", issued_at: 1, expires_at: 2,
      cookie_scope: "host", cookie_epoch: "epoch-0000000000000000",
    },
  };

  it.runIf(process.platform === "linux")("grants the changelog only in the same live view", async () => {
    const cwd = statSync(".", { bigint: true });
    const route = "/api/changelog";
    const view = `${fileView()}:${cwd.dev}:${cwd.ino}`;
    const grant = (value: string) => GET(new Request("http://localhost/api/auth/me", {
      headers: { "X-MSO-Native-Route": route, "X-MSO-Native-View": value },
    }));
    mocks.getSessionContext.mockResolvedValueOnce(viewer);
    const yes = await grant(view);
    expect(yes.status).toBe(204);
    expect(yes.headers.get("x-mso-native-authorized")).toBe(route);
    for (const bad of ["", view + "0", "different"]) {
      mocks.getSessionContext.mockResolvedValueOnce(viewer);
      const no = await grant(bad);
      expect(no.status).toBe(403);
      expect(no.headers.has("x-mso-native-authorized")).toBe(false);
    }
    expect((await grant(view)).status).toBe(401);
  });

  it.each(["stats", "processes"])("checks the live session for each %s read", async (metric) => {
    const route = "/api/v1/sys/" + metric;
    mocks.getSessionContext.mockResolvedValueOnce(viewer);
    const allowed = await probe(route);
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get("x-mso-native-authorized")).toBe(route);
    expect(allowed.headers.get("cache-control")).toBe("no-store");
    const revoked = await probe(route);
    expect(revoked.status).toBe(401);
    expect(revoked.headers.has("x-mso-native-authorized")).toBe(false);
    expect(revoked.headers.get("cache-control")).toBe("no-store");
  });

  it.each(["fs/read", "fs/list", "fs/search", "fs/usage", "sys/stats/extra", "sys/audit"])(
    "denies native %s even to an owner", async (path) => {
      mocks.getSessionContext.mockResolvedValueOnce({ ...viewer, role: "owner" });
      const denied = await probe("/api/v1/" + path);
      expect(denied.status).toBe(403);
      expect(denied.headers.has("x-mso-native-authorized")).toBe(false);
    },
  );

  const files = (route: string) => GET(new Request("http://localhost/api/auth/me", {
    headers: { "X-MSO-Native-Files": route, "X-MSO-Native-View": fileView() ?? "" },
  }));

  it.runIf(process.platform === "linux").each(["read", "usage"])("grants one fs/%s to a live session", async (name) => {
    const route = "/api/v1/fs/" + name;
    mocks.getSessionContext.mockResolvedValueOnce(viewer);
    const allowed = await files(route);
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get("x-mso-native-files")).toBe(route);
    expect(allowed.headers.has("x-mso-native-files-policy")).toBe(true);
    const revoked = await files(route);
    expect(revoked.status).toBe(401);
    expect(revoked.headers.has("x-mso-native-files-policy")).toBe(false);
  });

  it.each(["/api/v1/fs/write", "/api/v1/fs/zip", "/api/v1/fs/read/x", "http://", ""])("grants nothing for %j", async (route) => {
    mocks.getSessionContext.mockResolvedValueOnce({ ...viewer, role: "owner" });
    const denied = await files(route);
    expect(denied.status).toBe(403);
    expect(denied.headers.has("x-mso-native-files")).toBe(false);
  });
});
