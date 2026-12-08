import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const directory = await fs.mkdtemp(path.join(os.tmpdir(), "mso-activity-security-"));
const file = path.join(directory, "activity.jsonl");
process.env.OS_MCP_ACTIVITY_LOG = file;
const { recordCapabilityActivity, readCapabilityActivity } = await import("./activity");
beforeEach(async () => { await fs.rm(file, { force: true }); await fs.rm(`${file}.1`, { force: true }); });
afterAll(async () => { delete process.env.OS_MCP_ACTIVITY_LOG; await fs.rm(directory, { recursive: true, force: true }); });

describe("private activity metadata persistence", () => {
  it("projects approved fields and redacts text without persisting request bodies", async () => {
    const entry = { id: "test", tool: "fs_write", state: "completed" as const, target: "token=synthetic-value", detail: "password=synthetic-value", content: "request-body-not-for-log", arbitrary: "do-not-keep" };
    await recordCapabilityActivity(entry);
    const raw = await fs.readFile(file, "utf8");
    expect(raw).not.toContain("synthetic-value"); expect(raw).not.toContain("request-body-not-for-log"); expect(raw).not.toContain("arbitrary");
    expect((await readCapabilityActivity(1))[0].target).toBe("token=[redacted]");
  });
  it("leaves symlink destinations untouched and isolates diagnostic failures", async () => {
    const victim = path.join(directory, "victim"); await fs.writeFile(victim, "untouched", { mode: 0o600 }); await fs.symlink(victim, file);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await recordCapabilityActivity({ id: "refused", tool: "fs_write", state: "completed" });
      expect(await fs.readFile(victim, "utf8")).toBe("untouched"); expect(log).toHaveBeenCalled();
      await expect(readCapabilityActivity()).rejects.toThrow();
    } finally { log.mockRestore(); }
  });
  it("rejects invalid identities and oversized metadata cannot grow an unbounded record", async () => {
    expect(() => recordCapabilityActivity({ id: "bad\nrow", tool: "fs_write", state: "completed" })).toThrow();
    await recordCapabilityActivity({ id: "bounded", tool: "fs_write", state: "completed", detail: "x".repeat(20000) });
    expect(Buffer.byteLength(await fs.readFile(file))).toBeLessThan(1024);
  });

  it("rotates to a private .1 backup once the 8 MiB ceiling is reached", async () => {
    const seedBytes = 8 * 1024 * 1024 - 16;
    await fs.writeFile(file, Buffer.alloc(seedBytes, 0x61), { mode: 0o600 });
    await recordCapabilityActivity({ id: "after-rotate", tool: "fs_read", state: "completed", target: "post-rotation" });

    const rotatedStat = await fs.stat(`${file}.1`);
    const activeStat = await fs.stat(file);
    expect(rotatedStat.size).toBe(seedBytes);
    expect(rotatedStat.mode & 0o077).toBe(0);
    expect(activeStat.size).toBeLessThan(1024);
    expect((await readCapabilityActivity(1))[0]).toMatchObject({ id: "after-rotate", target: "post-rotation" });
  });

  it("refuses symlinked rotation backups without clobbering the target", async () => {
    const victim = path.join(directory, "rotate-victim");
    await fs.writeFile(victim, "untouched-backup", { mode: 0o600 });
    await fs.symlink(victim, `${file}.1`);
    await fs.writeFile(file, Buffer.alloc(8 * 1024 * 1024 - 16, 0x62), { mode: 0o600 });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await recordCapabilityActivity({ id: "blocked-rotate", tool: "fs_read", state: "completed" });
      expect(await fs.readFile(victim, "utf8")).toBe("untouched-backup");
      expect(log).toHaveBeenCalled();
    } finally { log.mockRestore(); }
  });

  it("refuses hardlinked rotation backups without truncating the target", async () => {
    const victim = path.join(directory, "hardlink-victim");
    await fs.writeFile(victim, "untouched-hardlink", { mode: 0o600 });
    await fs.link(victim, `${file}.1`);
    await fs.writeFile(file, Buffer.alloc(8 * 1024 * 1024 - 16, 0x63), { mode: 0o600 });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await recordCapabilityActivity({ id: "blocked-hardlink", tool: "fs_read", state: "completed" });
      expect(await fs.readFile(victim, "utf8")).toBe("untouched-hardlink");
      expect(log).toHaveBeenCalled();
    } finally { log.mockRestore(); }
  });
});
