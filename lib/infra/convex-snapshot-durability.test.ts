import { afterEach, expect, it, vi } from "vitest";
import { constants, promises as fs } from "node:fs";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import type { SnapshotImport } from "./convex-snapshot-store";

let root: string;
afterEach(async () => {
  vi.restoreAllMocks(); vi.doUnmock("@/lib/security-store-path"); vi.resetModules();
  delete process.env.OS_INFRA_STORE;
  await fs.rm(root, { recursive: true, force: true });
});

async function fixture(failure?: string) {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "mso-snapshot-durable-"));
  process.env.OS_INFRA_STORE = path.join(root, "infra.json");
  vi.resetModules();
  const directory = path.join(root, "convex-snapshots"), events: string[] = [];
  await fs.mkdir(directory, { mode: 0o700 });
  const originalOpen = fs.open.bind(fs), originalRename = fs.rename.bind(fs);
  const record: SnapshotImport = { id: randomUUID(), owner: "alice", connection: "destination", deploymentName: "destination-fixture-123", ownerUid: "owner-fixture", connectionUid: "connection-fixture", connectionRevision: 1, snapshotId: randomUUID(), destinationBackupId: randomUUID(), providerImportId: "provider-fixture", phase: "committing", createdAt: new Date().toISOString() };
  const target = path.join(directory, record.id + ".import.json");
  await fs.writeFile(target, JSON.stringify({ ...record, phase: "waiting_for_confirmation" }), { mode: 0o600 });
  vi.doMock("@/lib/security-store-path", () => ({ pinSecurityStorePath: async (filename: string, options: { durable?: boolean }) => {
    expect(options).toEqual({ durable: true });
    const handle = await originalOpen(path.dirname(filename), constants.O_RDONLY | constants.O_DIRECTORY);
    const sync = handle.sync.bind(handle), close = handle.close.bind(handle);
    vi.spyOn(handle, "sync").mockImplementation(async () => { events.push("directory-sync"); if (failure === "directory-sync") throw new Error(failure); await sync(); });
    vi.spyOn(handle, "close").mockImplementation(async () => { events.push("directory-close"); await close(); });
    return { file: filename, absolute: filename, directory: handle };
  } }));
  vi.spyOn(fs, "open").mockImplementation(async (...args: Parameters<typeof fs.open>) => {
    const handle = await originalOpen(...args);
    if (String(args[0]).endsWith(".tmp")) {
      expect(args.slice(1)).toEqual(["wx", 0o600]);
      const write = handle.writeFile.bind(handle), sync = handle.sync.bind(handle), close = handle.close.bind(handle);
      vi.spyOn(handle, "writeFile").mockImplementation(async (...input: Parameters<typeof handle.writeFile>) => { events.push("write"); if (failure === "write") throw new Error(failure); await write(...input); });
      vi.spyOn(handle, "sync").mockImplementation(async () => { events.push("file-sync"); if (failure === "file-sync") throw new Error(failure); await sync(); });
      vi.spyOn(handle, "close").mockImplementation(async () => { events.push("file-close"); await close(); });
    }
    return handle;
  });
  vi.spyOn(fs, "rename").mockImplementation(async (...args: Parameters<typeof fs.rename>) => {
    events.push("rename"); if (failure === "rename") throw new Error(failure); await originalRename(...args);
  });
  const { writeSnapshotRecord } = await import("./convex-snapshot-store");
  return { record, target, directory, events, write: () => writeSnapshotRecord(record, "import") };
}

it("flushes the private journal before publishing and flushes its directory before returning", async () => {
  const setup = await fixture(); await setup.write();
  expect(setup.events).toEqual(["write", "file-sync", "file-close", "rename", "directory-sync", "directory-close"]);
  expect(JSON.parse(await fs.readFile(setup.target, "utf8")).phase).toBe("committing");
  expect((await fs.stat(setup.target)).mode & 0o777).toBe(0o600);
});

it.each(["write", "file-sync", "rename", "directory-sync"])("rejects %s failure, closes handles and removes unpublished journal files", async failure => {
  const setup = await fixture(failure);
  await expect(setup.write()).rejects.toThrow(failure);
  expect(setup.events).toContain("file-close"); expect(setup.events.at(-1)).toBe("directory-close");
  expect(await fs.readdir(setup.directory)).toEqual([path.basename(setup.target)]);
  expect(JSON.parse(await fs.readFile(setup.target, "utf8")).phase).toBe(failure === "directory-sync" ? "committing" : "waiting_for_confirmation");
});
