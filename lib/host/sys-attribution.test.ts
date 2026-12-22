// Host mutations through the REAL error helper and preview store: who did it must reach
// the audit trail, and a refusal the owner can act on must not arrive as a generic 500.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ audit: vi.fn(), power: vi.fn(async () => ({ running: true })) }));
vi.mock("@/lib/agent/server", () => ({ verifyAuth: async () => true }));
vi.mock("@/lib/auth/require-session", () => ({
  getSessionContext: async () => ({ role: "owner", session: { device_id: "phone" } }),
  getSessionActor: async () => "phone",
}));
vi.mock("@/lib/host/audit-api", () => ({ audit: mocks.audit }));
vi.mock("@/lib/host/cleanup", () => ({
  scanCleanup: async () => [{ id: "npm-cache", label: "npm", desc: "", bytes: 1, available: true }],
  runCleanup: async () => [{ id: "npm-cache", ok: true, freedBytes: 1 }],
}));
vi.mock("@/lib/host/self-update", () => ({
  getUpdateStatus: async () => ({}), startUpdate: async () => ({ current: "a", behind: 1 }),
}));
vi.mock("@/lib/prefs/auto-update-state", () => ({ clearAutoUpdatePause: async () => {} }));
vi.mock("@/lib/host/update-automation", () => ({
  readAutomationState: async () => ({}),
  applyAutomation: async () => ({ prefs: { auto: true, channel: "stable" }, active: true }),
}));
vi.mock("@/lib/host/memory-backup-api", () => ({ createMemoryBackup: async () => ({ id: "b1" }) }));
vi.mock("@/lib/camoufox/service", () => ({ setCamoufoxEnabled: mocks.power, camoufoxStatus: vi.fn() }));

const { handleGetSysCleanup, handlePostSysCleanup } = await import("./sys-cleanup-service");
const { handlePostSysUpdate } = await import("./sys-update-service");
const { handlePostSysUpdateAutomation } = await import("./sys-update-automation-service");
const { handlePostSysMemoryBackup } = await import("./sys-memory-backup-service");
const { handlePostCamoufoxService } = await import("@/lib/camoufox/http");

const post = (body: unknown) => new Request("http://localhost/x", {
  method: "POST", headers: { origin: "http://localhost", host: "localhost" },
  body: typeof body === "string" ? body : JSON.stringify(body),
});

beforeEach(() => mocks.audit.mockClear());

describe("host mutations", () => {
  it.each([
    ["update", handlePostSysUpdate, {}],
    ["update automation", handlePostSysUpdateAutomation, { updates: { auto: true } }],
    ["memory backup", handlePostSysMemoryBackup, { action: "create", confirm: true }],
    ["browser power", handlePostCamoufoxService, { action: "start" }],
  ] as const)("records which device ran %s", async (_name, handler, body) => {
    expect((await handler(post(body))).status).toBe(200);
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ actor: "phone", ok: true }));
  });

  it("records the device for a cleanup and explains an expired preview", async () => {
    const { preview } = await (await handleGetSysCleanup(post({}))).json();
    const body = { ids: ["npm-cache"], preview_id: preview.id, confirm: true };
    expect((await handlePostSysCleanup(post(body))).status).toBe(200);
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "sys.cleanup", actor: "phone" }));

    const again = await handlePostSysCleanup(post(body)); // single use
    expect(again.status).toBe(409);
    expect((await again.json()).error).toMatch(/rescan first/);
  });

  it.each([handlePostSysCleanup, handlePostCamoufoxService, handlePostSysUpdateAutomation])(
    "answers 400 to a malformed body", async (handler) => {
      expect((await handler(post("{"))).status).toBe(400);
    });
});
