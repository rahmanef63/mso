import { beforeEach, describe, expect, it, vi } from "vitest";

const { verifyAuthMock, getAiUsageSnapshotMock } = vi.hoisted(() => ({
  verifyAuthMock: vi.fn(),
  getAiUsageSnapshotMock: vi.fn(),
}));

vi.mock("@/lib/agent/server", () => ({ verifyAuth: verifyAuthMock }));
vi.mock("@/lib/host/ai-usage-api", () => ({ getAiUsageSnapshot: getAiUsageSnapshotMock }));

import { GET } from "./route";

describe("GET /api/v1/sys/ai-usage", () => {
  beforeEach(() => {
    verifyAuthMock.mockReset();
    getAiUsageSnapshotMock.mockReset();
  });

  it("rejects non-owner / unauthenticated callers with 401", async () => {
    verifyAuthMock.mockResolvedValue(false);
    const res = await GET(new Request("https://mso.example/api/v1/sys/ai-usage"));
    expect(res.status).toBe(401);
    expect(verifyAuthMock).toHaveBeenCalledWith(expect.any(Request), "owner");
    expect(getAiUsageSnapshotMock).not.toHaveBeenCalled();
  });

  it("returns private no-store snapshot for Owner and forwards refresh=1", async () => {
    verifyAuthMock.mockResolvedValue(true);
    getAiUsageSnapshotMock.mockResolvedValue({
      enabled: true,
      checkedAt: "2026-12-06T10:00:00.000Z",
      cacheTtlMs: 300_000,
      cached: false,
      providers: [],
    });

    const res = await GET(new Request("https://mso.example/api/v1/sys/ai-usage?refresh=1"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store, private");
    expect(getAiUsageSnapshotMock).toHaveBeenCalledWith({ forceRefresh: true });
    const body = await res.json();
    expect(body.enabled).toBe(true);
  });
});
