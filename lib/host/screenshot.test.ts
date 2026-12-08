import { EventEmitter } from "node:events";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MIN_SECRET_LEN, verifySession } from "@/lib/auth/session";
import { isActiveEphemeralViewerSession } from "@/lib/auth/ephemeral-viewer";
import { CdpPipeClient } from "./cdp-pipe";

const SECRET = "m".repeat(MIN_SECRET_LEN);
let tmpDir = "";

const spawnMock = vi.fn();
vi.mock("child_process", () => ({ spawn: (...args: unknown[]) => spawnMock(...args) }));

function createFakeChrome(opts?: { failScreenshot?: boolean }) {
  const pipeIn = new PassThrough(); // parent writes -> fake chrome reads
  const pipeOut = new PassThrough(); // fake chrome writes -> parent reads
  const proc = Object.assign(new EventEmitter(), {
    stdio: [null, null, null, pipeIn, pipeOut],
    kill: vi.fn(),
  });
  let cookieSet: Record<string, unknown> | null = null;
  let buf = Buffer.alloc(0);

  pipeIn.on("data", (chunk: Buffer) => {
    buf = Buffer.concat([buf, chunk]);
    let nul = buf.indexOf(0);
    while (nul !== -1) {
      const msg = JSON.parse(buf.subarray(0, nul).toString("utf8")) as {
        id: number;
        method: string;
        params?: Record<string, unknown>;
      };
      buf = buf.subarray(nul + 1);
      const reply = (payload: Record<string, unknown>) =>
        pipeOut.write(`${JSON.stringify({ id: msg.id, ...payload })}\0`);
      if (msg.method === "Target.getTargets") {
        reply({ result: { targetInfos: [{ targetId: "page-1", type: "page" }] } });
      } else if (msg.method === "Target.attachToTarget") {
        reply({ result: { sessionId: "sess-1" } });
      } else if (msg.method === "Network.setCookie") {
        cookieSet = msg.params ?? null;
        reply({ result: { success: true } });
      } else if (msg.method === "Runtime.evaluate") {
        const expr = String(msg.params?.expression ?? "");
        const value = expr.includes("querySelectorAll('img')") ? [] : true;
        reply({ result: { result: { value } } });
      } else if (msg.method === "Page.captureScreenshot") {
        if (opts?.failScreenshot) reply({ error: { message: "capture failed" } });
        else reply({ result: { data: "iVBORw0KGgo=" } });
      } else {
        reply({ result: {} });
      }
      nul = buf.indexOf(0);
    }
  });

  return { proc, getCookieSet: () => cookieSet };
}

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "mso-shot-test-"));
  vi.stubEnv("OS_SESSION_SECRET", SECRET);
  vi.stubEnv("OS_DEVICE_STORE", path.join(tmpDir, "auth-devices.json"));
  vi.stubEnv("OS_SCREENSHOT_ORIGIN", "http://127.0.0.1:4005");
  spawnMock.mockReset();
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(tmpDir, { recursive: true, force: true });
});

describe("CdpPipeClient and buildChromeArgs (M8)", () => {
  it("builds Chrome args with --remote-debugging-pipe and never --remote-debugging-port", async () => {
    const { buildChromeArgs } = await import("./screenshot");
    const args = buildChromeArgs("/tmp/profile");
    expect(args).toContain("--remote-debugging-pipe");
    expect(args.some((a) => a.includes("remote-debugging-port"))).toBe(false);
  });

  it("handles NUL-delimited chunked frames, sessionId routing, CDP errors, and pipe close", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const client = new CdpPipeClient(input, output);
    const written: string[] = [];
    input.on("data", (chunk: Buffer) => written.push(chunk.toString("utf8")));

    const p1 = client.call<{ ok: boolean }>("Page.enable", { a: 1 }, "s-42");
    const p2 = client.call("Bad.method");

    const sent = written.join("").split("\0").filter(Boolean).map((s) => JSON.parse(s));
    expect(sent[0]).toEqual({ id: 1, method: "Page.enable", params: { a: 1 }, sessionId: "s-42" });
    expect(sent[1]).toEqual({ id: 2, method: "Bad.method", params: {} });

    // Deliver response 1 split across two chunks + response 2 in same chunk
    const combined = `${JSON.stringify({ id: 1, result: { ok: true } })}\0${JSON.stringify({ id: 2, error: { message: "boom" } })}\0`;
    output.write(combined.slice(0, 12));
    output.write(combined.slice(12));

    await expect(p1).resolves.toEqual({ ok: true });
    await expect(p2).rejects.toThrow("boom");

    const p3 = client.call("Pending.call");
    client.close("done");
    await expect(p3).rejects.toThrow("done");
  });
});

describe("captureMsoScreen privilege isolation (M8)", () => {
  it("uses --remote-debugging-pipe, mints an ephemeral viewer session without touching approved devices, and revokes after capture", async () => {
    const { proc, getCookieSet } = createFakeChrome();
    spawnMock.mockReturnValue(proc);
    const { captureMsoScreen } = await import("./screenshot");

    const shot = await captureMsoScreen({ shell: "macos", width: 1200, height: 800 });
    expect(shot).toEqual({ mimeType: "image/png", data: "iVBORw0KGgo=", width: 1200, height: 800, shell: "macos" });

    expect(spawnMock).toHaveBeenCalledOnce();
    const [, args, spawnOpts] = spawnMock.mock.calls[0] as [string, string[], { stdio: string[] }];
    expect(args).toContain("--remote-debugging-pipe");
    expect(args.some((a) => a.includes("remote-debugging-port"))).toBe(false);
    expect(spawnOpts.stdio).toEqual(["ignore", "ignore", "ignore", "pipe", "pipe"]);

    const cookie = getCookieSet()!;
    expect(cookie.name).toBe("session");
    const payload = verifySession(String(cookie.value), SECRET);
    expect(payload?.ephemeral_viewer).toBe(true);
    expect(payload?.device_id?.startsWith("ephemeral-viewer-")).toBe(true);
    // Ephemeral session must be immediately revoked in finally
    expect(isActiveEphemeralViewerSession(payload!.device_id!)).toBe(false);
  });

  it("revokes the ephemeral viewer session even when capture fails", async () => {
    const { proc, getCookieSet } = createFakeChrome({ failScreenshot: true });
    spawnMock.mockReturnValue(proc);
    const { captureMsoScreen } = await import("./screenshot");

    await expect(captureMsoScreen({ shell: "macos" })).rejects.toThrow("capture failed");
    const payload = verifySession(String(getCookieSet()!.value), SECRET);
    expect(payload?.device_id).toBeDefined();
    expect(isActiveEphemeralViewerSession(payload!.device_id!)).toBe(false);
  });
});
