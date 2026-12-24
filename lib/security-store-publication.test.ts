import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { withSecurityStoreLock } from "./security-store-lock";

const roots: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

// Ordinary storage failures must not leave a published guard which still names this
// live process, or a partially written candidate. No real store or host is used.
it.each([
  { stage: "guard", writeNumber: 1, failure: "write" },
  { stage: "guard", writeNumber: 1, failure: "sync" },
  { stage: "primary", writeNumber: 2, failure: "write" },
  { stage: "primary", writeNumber: 2, failure: "sync" },
])("recovers after a $stage owner-record $failure error", async ({ writeNumber, failure }) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mso-publication-"));
  roots.push(root);
  const store = path.join(root, "store.json"), run = vi.fn(async () => "entered");
  const diskError = Object.assign(new Error("fixture storage failure"), { code: "EIO" });
  const open = fs.open.bind(fs);
  let writes = 0;
  const intercept = vi.spyOn(fs, "open").mockImplementation(async (...args) => {
    const handle = await open(...args);
    if (args[1] === "wx" && ++writes === writeNumber) {
      if (failure === "sync") vi.spyOn(handle, "sync").mockRejectedValueOnce(diskError);
      else {
        const write = handle.writeFile.bind(handle);
        vi.spyOn(handle, "writeFile").mockImplementationOnce(async () => {
          await write("partial owner record"); throw diskError;
        });
      }
    }
    return handle;
  });
  await expect(withSecurityStoreLock(store, run)).rejects.toBe(diskError);
  expect(run).not.toHaveBeenCalled();
  intercept.mockRestore();
  expect(await fs.readdir(root)).toEqual([]);
  await expect(withSecurityStoreLock(store, run, { busyTimeoutMs: 50 })).resolves.toBe("entered");
  expect(run).toHaveBeenCalledOnce();
});

// A failed private staging cleanup may leave an unrelated candidate file; it
// must never mask a successful canonical lock acquisition or strand that lock.
it("preserves the acquired result when private candidate cleanup fails", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mso-publication-"));
  roots.push(root);
  const store = path.join(root, "store.json"), run = vi.fn(async () => "entered");
  const unlink = fs.unlink.bind(fs);
  const intercept = vi.spyOn(fs, "unlink").mockImplementation(async (file) => {
    if (String(file).endsWith(".candidate")) throw Object.assign(new Error("fixture cleanup failure"), { code: "EIO" });
    return unlink(file);
  });
  await expect(withSecurityStoreLock(store, run)).resolves.toBe("entered");
  intercept.mockRestore();
  const leftovers = await fs.readdir(root);
  expect(leftovers.length).toBeGreaterThan(0);
  expect(leftovers.every((name) => name.endsWith(".candidate"))).toBe(true);
  await expect(withSecurityStoreLock(store, run)).resolves.toBe("entered");
  expect(run).toHaveBeenCalledTimes(2);
});
