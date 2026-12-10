import { afterAll, afterEach, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { SessionPayload } from "@/lib/auth/session";

const mocks = vi.hoisted(() => ({
  verifyAuth: vi.fn(async () => true),
  session: null as SessionPayload | null,
  data: null as ((chunk: string, offset: number) => void) | null,
  detach: vi.fn(),
  close: vi.fn(),
  attach: vi.fn(),
  hasPty: vi.fn((_id: string, _actor: string) => true),
}));
vi.mock("@/lib/agent/server", () => ({ verifyAuth: mocks.verifyAuth }));
vi.mock("@/lib/auth/require-session", () => ({
  getSessionContext: async () => (mocks.session ? { session: mocks.session, role: "owner" } : null),
}));
vi.mock("@/lib/host/terminal-api", () => ({
  hasPty: (id: string, actor: string) => mocks.hasPty(id, actor),
  closePty: mocks.close,
  attachPty: (id: string, owner: string, from: number, callbacks: { onData: typeof mocks.data }) => {
    mocks.attach(id, owner, from);
    mocks.data = callbacks.onData;
    return mocks.detach;
  },
}));

const root = await mkdtemp(path.join(os.tmpdir(), "mso-term-live-"));
process.env.OS_DEVICE_STORE = path.join(root, "devices.json");
const devices = await import("@/lib/auth/device-store");
const liveAuth = await import("@/lib/auth/live-authorization");
const { GET } = await import("./route");
const { handleTermStream } = await import("@/lib/host/term-stream-service");
const id = "a".repeat(32);
await devices.approveDevice(id); await devices.approveDevice("b".repeat(32));
afterEach(async () => {
  await devices.setDeviceRole(id, "owner");
  mocks.close.mockClear();
  mocks.detach.mockClear();
  mocks.attach.mockClear();
  mocks.verifyAuth.mockResolvedValue(true);
  mocks.hasPty.mockReturnValue(true);
  vi.restoreAllMocks();
});
afterAll(async () => { delete process.env.OS_DEVICE_STORE; await rm(root, { recursive: true, force: true }); });

it("refuses the stream without an authenticated session instead of opening and closing it", async () => {
  const policy = await devices.currentSessionPolicy("host");
  mocks.session = { device_id: id, issued_at: Date.now(), expires_at: Date.now() + 60_000, cookie_scope: policy.scope, cookie_epoch: policy.epoch };
  mocks.verifyAuth.mockResolvedValueOnce(false);
  const unauthedRes = await GET(new Request("https://host.test/api/v1/term/stream?id=pty"));
  expect(unauthedRes.status).toBe(401);
  expect(await unauthedRes.json()).toEqual({ error: "unauthorized" });
  expect(mocks.attach).not.toHaveBeenCalled();

  mocks.session = null;
  mocks.verifyAuth.mockResolvedValueOnce(true);
  const noSessionRes = await GET(new Request("https://host.test/api/v1/term/stream?id=pty"));
  expect(noSessionRes.status).toBe(401);
  expect(await noSessionRes.json()).toEqual({ error: "unauthorized" });
  expect(mocks.attach).not.toHaveBeenCalled();
});

it("refuses initial connect with 403 when device was already demoted before opening the stream", async () => {
  const policy = await devices.currentSessionPolicy("host");
  await devices.setDeviceRole(id, "viewer");
  mocks.session = { device_id: id, issued_at: Date.now(), expires_at: Date.now() + 60_000, cookie_scope: policy.scope, cookie_epoch: policy.epoch };
  const res = await GET(new Request("https://host.test/api/v1/term/stream?id=pty"));
  expect(res.status).toBe(403);
  expect(mocks.attach).not.toHaveBeenCalled();
});

it("refuses with 400 without opening the stream when pty does not exist", async () => {
  const policy = await devices.currentSessionPolicy("host");
  mocks.session = { device_id: id, issued_at: Date.now(), expires_at: Date.now() + 60_000, cookie_scope: policy.scope, cookie_epoch: policy.epoch };
  mocks.hasPty.mockReturnValueOnce(false);
  const res = await GET(new Request("https://host.test/api/v1/term/stream?id=unknown-pty"));
  expect(res.status).toBe(400);
  expect(mocks.attach).not.toHaveBeenCalled();
});

it("checks Owner authority on connect and on an interval timer (not per PTY chunk) and kills the PTY after demotion", async () => {
  const authSpy = vi.spyOn(liveAuth, "liveSessionAuthorized");
  const policy = await devices.currentSessionPolicy("host");
  mocks.session = { device_id: id, issued_at: Date.now(), expires_at: Date.now() + 60_000, cookie_scope: policy.scope, cookie_epoch: policy.epoch };
  const response = await handleTermStream(new Request("https://host.test/api/v1/term/stream?id=pty"), { authorityIntervalMs: 50 });
  expect(response.status).toBe(200);
  expect(authSpy).toHaveBeenCalledTimes(1);

  const reader = response.body!.getReader();
  for (let i = 0; i < 20; i += 1) {
    mocks.data!(`chunk-${i}`, i * 10);
  }
  let text = "";
  while (!text.includes("event: data")) {
    const next = await reader.read();
    expect(next.done).toBe(false);
    text += new TextDecoder().decode(next.value);
  }
  expect(text.startsWith(": open\n\n")).toBe(true);
  // Streaming 20 chunks must not trigger per-chunk auth-devices.json reads.
  expect(authSpy.mock.calls.length).toBeLessThanOrEqual(2);

  await devices.setDeviceRole(id, "viewer");
  // Drain any queued frames already enqueued before the interval tick; the timer closes the stream.
  let closed = false;
  for (let i = 0; i < 30; i += 1) {
    const next = await reader.read();
    if (next.done) { closed = true; break; }
  }
  expect(closed).toBe(true);
  expect(mocks.detach).toHaveBeenCalled();
  expect(mocks.close).toHaveBeenCalledWith("pty", id);
});
