import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { MsoRequest } from "@/lib/http/mso-fetch";

// v1 kept the owner's update automation settings (auto + channel) server-side, so
// they survived a Settings reload and were not clobbered by an unrelated
// appearance save. The existing route test mocks the store, so nothing locked
// that round-trip. These cases use the real prefs file in a temp dir.

let dir = "";

vi.mock("@/lib/auth/require-session", () => ({
  requireSession: vi.fn(async () => true),
}));

vi.mock("@/lib/host/update-automation", async () => {
  const store = await import("@/lib/prefs/store");
  const updates = await import("@/lib/prefs/updates");
  return {
    // Same merge + write the real authority performs, without touching systemd.
    applyAutomation: async (patch: { auto?: boolean; channel?: "stable" | "main" }) => {
      const current = updates.resolveUpdates((await store.readPrefs()).updates);
      const next = { ...current, ...patch };
      await store.writePrefs({ updates: next });
      return { prefs: next, timer: { installed: false, enabled: false, active: false }, active: false, last: null, drift: null };
    },
  };
});

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "mso-prefs-reload-"));
  process.env.OS_PREFS_PATH = path.join(dir, "prefs.json");
});

afterAll(async () => {
  delete process.env.OS_PREFS_PATH;
  await rm(dir, { recursive: true, force: true });
});

function post(body: unknown): MsoRequest {
  return new MsoRequest("https://mso.example/api/prefs", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("update settings survive a Settings reload", () => {
  it("keeps auto+channel after saving and re-reading through a fresh module graph", async () => {
    const { POST } = await import("./route");
    const saved = await POST(post({ updates: { auto: true, channel: "stable" } }));
    expect(saved.status).toBe(200);

    // A reload is a new module graph reading the same file.
    vi.resetModules();
    const { GET } = await import("./route");
    const response = await GET();
    expect(response.status).toBe(200);
    const prefs = await response.json() as { updates?: { auto: boolean; channel: string } };
    expect(prefs.updates).toEqual({ auto: true, channel: "stable" });
  });

  it("does not let an appearance save reset the stored update channel", async () => {
    vi.resetModules();
    const { POST } = await import("./route");
    expect((await POST(post({ tweaks: { accent: "#123456" } }))).status).toBe(200);

    vi.resetModules();
    const { GET } = await import("./route");
    const prefs = await (await GET()).json() as { tweaks?: unknown; updates?: { auto: boolean; channel: string } };
    expect(prefs.tweaks).toMatchObject({ accent: "#123456" });
    expect(prefs.updates).toEqual({ auto: true, channel: "stable" });
    const onDisk = JSON.parse(await readFile(path.join(dir, "prefs.json"), "utf8")) as { updates: unknown };
    expect(onDisk.updates).toEqual({ auto: true, channel: "stable" });
  });

  it("rejects an unknown channel without rewriting the stored settings", async () => {
    vi.resetModules();
    const { POST } = await import("./route");
    expect((await POST(post({ updates: { channel: "nightly" } }))).status).toBe(400);
    const onDisk = JSON.parse(await readFile(path.join(dir, "prefs.json"), "utf8")) as { updates: unknown };
    expect(onDisk.updates).toEqual({ auto: true, channel: "stable" });
  });

  it("changing only the channel keeps auto enabled across the reload", async () => {
    vi.resetModules();
    const { POST } = await import("./route");
    expect((await POST(post({ updates: { channel: "main" } }))).status).toBe(200);

    vi.resetModules();
    const { GET } = await import("./route");
    const prefs = await (await GET()).json() as { updates?: { auto: boolean; channel: string } };
    expect(prefs.updates).toEqual({ auto: true, channel: "main" });
  });
});
