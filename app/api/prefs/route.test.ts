import { beforeEach, describe, expect, it, vi } from "vitest";
import { MsoRequest } from "@/lib/http/mso-fetch";

const mocks = vi.hoisted(() => ({
  requireSession: vi.fn(async () => true),
  readPrefs: vi.fn(async () => ({ quicklinks: [] })),
  writePrefs: vi.fn(async () => ({ quicklinks: [], updatedAt: 1 })),
  applyAutomation: vi.fn(async () => ({ prefs: { auto: true, channel: "stable" } })),
}));
vi.mock("@/lib/auth/require-session", () => ({ requireSession: mocks.requireSession }));
vi.mock("@/lib/prefs/store", () => ({ readPrefs: mocks.readPrefs, writePrefs: mocks.writePrefs }));
vi.mock("@/lib/host/update-automation", () => ({ applyAutomation: mocks.applyAutomation }));

beforeEach(() => {
  mocks.requireSession.mockReset().mockResolvedValue(true);
  mocks.readPrefs.mockClear();
  mocks.writePrefs.mockClear();
  mocks.applyAutomation.mockClear();
});

describe("shared preferences role boundary", () => {
  it("allows any approved device to read the deployment preferences", async () => {
    const { GET } = await import("./route");
    expect((await GET()).status).toBe(200);
    expect(mocks.requireSession).toHaveBeenCalledWith();
    expect(mocks.readPrefs).toHaveBeenCalledOnce();
  });

  it("requires Owner before changing cross-device preferences", async () => {
    const { POST } = await import("./route");
    const request = new MsoRequest("https://mso.example/api/prefs", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ quicklinks: [] }),
    });
    expect((await POST(request)).status).toBe(200);
    expect(mocks.requireSession).toHaveBeenCalledWith("owner");
    expect(mocks.writePrefs).toHaveBeenCalledWith({ quicklinks: [] });
  });

  it("does not parse or persist a delegated device's mutation", async () => {
    mocks.requireSession.mockResolvedValue(false);
    const { POST } = await import("./route");
    const request = new MsoRequest("https://mso.example/api/prefs", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ quicklinks: [{ id: "x" }] }),
    });
    expect((await POST(request)).status).toBe(401);
    expect(mocks.writePrefs).not.toHaveBeenCalled();
    expect(mocks.applyAutomation).not.toHaveBeenCalled();
  });

  it("routes the updates section through the automation authority, not a bare file write", async () => {
    const { POST } = await import("./route");
    const request = new MsoRequest("https://mso.example/api/prefs", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ updates: { auto: true, channel: "main" } }),
    });
    expect((await POST(request)).status).toBe(200);
    expect(mocks.applyAutomation).toHaveBeenCalledWith({ auto: true, channel: "main" }, expect.objectContaining({ root: expect.any(String) }));
    // Enabling must not be persisted as raw prefs behind the authority's back.
    expect(mocks.writePrefs).not.toHaveBeenCalled();
  });

  it("rejects an updates patch that could mean anything else", async () => {
    const { POST } = await import("./route");
    for (const updates of [{ auto: true, ref: "origin/main" }, { channel: "nightly" }, { auto: "yes" }]) {
      const request = new MsoRequest("https://mso.example/api/prefs", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ updates }),
      });
      expect((await POST(request)).status).toBe(400);
    }
    expect(mocks.applyAutomation).not.toHaveBeenCalled();
  });

  it("reports a refused save instead of claiming success", async () => {
    mocks.writePrefs.mockRejectedValueOnce(new Error("The preferences file is corrupt."));
    const { POST } = await import("./route");
    const response = await POST(new MsoRequest("https://mso.example.test/api/prefs", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ quicklinks: [] }),
    }));
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({ error: "The preferences file is corrupt." });
  });
});
