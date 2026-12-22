import { spawnSync } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Valid JSON of the wrong shape is damage, not a first run. Both writers of the
// allowlist must refuse it, or the next pending login replaces it with an empty one.
const DEV = "a".repeat(32);
const command = path.resolve(__dirname, "../../scripts/approve-device.js");
let dir: string;
let store: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "mso-devshape-"));
  store = path.join(dir, "auth-devices.json");
  vi.resetModules();
  vi.stubEnv("OS_DEVICE_STORE", store);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(dir, { recursive: true, force: true });
});

const approve = () => spawnSync(process.execPath, [command, DEV, "phone"], {
  env: { ...process.env, OS_DEVICE_STORE: store }, encoding: "utf8",
});

describe("device allowlist shape", () => {
  it.each([
    ["an array document", "[]"],
    ["a string document", '"approved"'],
    ["null", "null"],
    ["an array of approvals", '{"approved":[{"id":"x"}],"pending":{}}'],
    ["a string of approvals", '{"approved":"lost","pending":{}}'],
    ["an array of pending devices", '{"approved":{},"pending":[]}'],
  ])("refuses %s in the server and the CLI without rewriting it", async (_name, damaged) => {
    await fs.writeFile(store, damaged, { mode: 0o600 });
    const { recordPending, listDevices, currentSessionPolicy } = await import("./device-store");
    await expect(listDevices()).rejects.toThrow(/device store is corrupt/);
    await expect(recordPending(DEV, "phone", "203.0.113.1")).rejects.toThrow(/device store is corrupt/);
    await expect(currentSessionPolicy("host")).rejects.toThrow(/device store is corrupt/);
    const cli = approve();
    expect(cli.status).not.toBe(0);
    expect(cli.stderr).toContain("device store is corrupt");
    expect(await fs.readFile(store, "utf8")).toBe(damaged);
  });

  it("still accepts a store that has no pending section", async () => {
    await fs.writeFile(store, "{}", { mode: 0o600 });
    const { listDevices } = await import("./device-store");
    await expect(listDevices()).resolves.toEqual({ approved: {}, pending: {} });
    expect(approve().status).toBe(0);
    expect((await listDevices()).approved[DEV].role).toBe("owner");
  });
});
