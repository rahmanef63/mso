// The replay is delivered synchronously INSIDE attachPty, before its detach function
// exists. This drives the real session manager (only node-pty is faked) to prove a
// stream that ends during that window leaves no listener behind.
import { beforeEach, describe, expect, it, vi } from "vitest";

const pty = vi.hoisted(() => ({ emit: [] as ((data: string) => void)[] }));
vi.mock("node-pty", () => ({
  spawn: () => {
    const index = pty.emit.push(() => {}) - 1;
    return {
      onData: (cb: (data: string) => void) => { pty.emit[index] = cb; },
      onExit: () => {}, write: () => {}, resize: () => {}, kill: () => {},
    };
  },
}));
vi.mock("@/lib/agent/server", () => ({ verifyAuth: async () => true }));
vi.mock("@/lib/auth/require-session", () => ({ getSessionContext: async () => ({ session: { device_id: "owner" } }) }));
vi.mock("@/lib/auth/live-authorization", () => ({ liveSessionAuthorized: async () => true }));

const { openPty } = await import("./pty");
const { handleTermStream } = await import("./term-stream-service");
const sessions = (globalThis as unknown as { __osPtySessions: Map<string, { listeners: Set<unknown> }> }).__osPtySessions;

beforeEach(() => { sessions.clear(); pty.emit.length = 0; });

async function open() {
  const { id } = await openPty({ cols: 80, rows: 24, owner: "owner" });
  return { id, emit: pty.emit.at(-1)! };
}
const connect = (id: string, init?: RequestInit) =>
  handleTermStream(new Request(`https://host.test/api/v1/term/stream?id=${id}`, init));

describe("terminal stream replay", () => {
  it("delivers a full replay buffer in one connection", async () => {
    const { id, emit } = await open();
    for (let i = 0; i < 64; i += 1) emit("a".repeat(4096));
    const response = await connect(id);
    const reader = response.body!.getReader();
    let frames = 0;
    while (frames < 64) {
      const { done, value } = await reader.read();
      expect(done).toBe(false);
      frames += new TextDecoder().decode(value).split("event: data").length - 1;
    }
    expect(sessions.get(id)!.listeners.size).toBe(1);
    await reader.cancel();
    expect(sessions.get(id)!.listeners.size).toBe(0);
  });

  it("detaches when the replay itself overflows the client queue", async () => {
    const { id, emit } = await open();
    for (let i = 0; i < 64; i += 1) emit("\u4e00".repeat(4096)); // 3 bytes each, 4 in base64
    const response = await connect(id);
    expect((await response.text()).length).toBeGreaterThan(0); // ended by the server
    expect(sessions.get(id)!.listeners.size).toBe(0);
  });

  it("detaches when the client had already gone away", async () => {
    const { id } = await open();
    await connect(id, { signal: AbortSignal.abort() });
    expect(sessions.get(id)!.listeners.size).toBe(0);
  });
});

it("holds the eight-shell cap when opens arrive together", async () => {
  const results = await Promise.allSettled(
    Array.from({ length: 12 }, () => openPty({ cols: 80, rows: 24, owner: "owner" })),
  );
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(8);
  expect(pty.emit).toHaveLength(8);
});
