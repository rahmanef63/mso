import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiError } from "@/lib/host/api-error";
import { SecurityStoreBusyError, storeBusyDetail, storeBusyMessage, storePreflight } from "./security-store-busy";
import { withSecurityStoreLock } from "./security-store-lock";

const roots: string[] = [];
async function tempStore() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mso-busy-"));
  roots.push(root);
  return path.join(root, "private-name.json");
}
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});
const fast = { waitMs: 2, busyTimeoutMs: 25, staleMs: 1_000 };
const busy = async (store: string, options = fast) => {
  const fn = vi.fn(async () => undefined);
  const error = await withSecurityStoreLock(store, fn, options).then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(SecurityStoreBusyError);
  expect(fn).not.toHaveBeenCalled();
  return error as SecurityStoreBusyError;
};

describe("busy security store", () => {
  it("names an active owner, keeps its lock, and works again once it is released", async () => {
    const store = await tempStore();
    await fs.writeFile(`${store}.lock`, `${process.pid}:live-token`, { mode: 0o600 });
    expect((await busy(store)).reason).toBe("active_owner");
    expect(await fs.readFile(`${store}.lock`, "utf8")).toBe(`${process.pid}:live-token`);
    await fs.unlink(`${store}.lock`);
    await expect(withSecurityStoreLock(store, async () => "done", fast)).resolves.toBe("done");
  });

  it("runs each overlapping caller once, and a refused one not at all", async () => {
    const store = await tempStore();
    let runs = 0, release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let entered!: () => void;
    const holding = new Promise<void>((resolve) => { entered = resolve; });
    const first = withSecurityStoreLock(store, async () => { runs += 1; entered(); await held; });
    await holding;
    await busy(store);
    release();
    await first;
    await withSecurityStoreLock(store, async () => { runs += 1; });
    expect(runs).toBe(2);
  });

  it.each([["999999999:dead", 0], ["", 5_000]])("reports a guard left by a crash and does not remove it (%j)", async (owner, ageMs) => {
    const store = await tempStore(), guard = `${store}.lock.recovery`;
    await fs.writeFile(guard, owner, { mode: 0o600 });
    const then = new Date(Date.now() - ageMs);
    await fs.utimes(guard, then, then);
    const detail = storeBusyDetail(await storePreflight("session_artifacts", () => busy(store)));
    expect(detail).toMatchObject({ reason: "abandoned_guard", retryable: false });
    expect(detail.retryAfterMs).toBeUndefined();
    expect(await fs.readFile(guard, "utf8")).toBe(owner);
  });

  it("claims not_started only for a marked preflight and never retries an uncertain write", async () => {
    const preflight = await storePreflight("session_artifacts", async () => { throw new SecurityStoreBusyError("active_owner"); }).catch((e) => e);
    expect(storeBusyDetail(preflight)).toMatchObject({ outcome: "not_started", category: "session_artifacts", retryable: true, retryAfterMs: 2000 });
    const inside = new SecurityStoreBusyError("active_owner");
    expect(storeBusyDetail(inside)).toMatchObject({ outcome: "unknown", retryable: false });
    expect(storeBusyMessage(storeBusyDetail(inside))).toContain("Do not repeat it automatically");
    expect(storeBusyDetail(inside, true)).toMatchObject({ outcome: "no_change", retryable: true });
  });

  it("answers REST callers without a path, owner or lock contents", async () => {
    const log = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const store = await tempStore();
    await fs.writeFile(`${store}.lock`, `${process.pid}:live-token`, { mode: 0o600 });
    const error = await busy(store);
    error.preflight = "mcp_session";
    const rest = apiError("test", error);
    expect(rest.status).toBe(503);
    const text = await rest.text() + JSON.stringify(log.mock.calls);
    expect(text).toContain(error.correlationId);
    for (const secret of ["private-name", "live-token", path.dirname(store), String(process.pid) + ":"]) expect(text).not.toContain(secret);
  });
});
