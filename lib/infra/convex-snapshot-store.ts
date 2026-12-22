import { constants, promises as fs } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { withSecurityStoreLock } from "@/lib/security-store-lock";
import { pinSecurityStorePath } from "@/lib/security-store-path";
import { INFRA_STORE_PATH, readIntegrationState } from "./connection-storage";
import { selectStoredConnection } from "./stored-connection";
import { IntegrationError, identity } from "./identity";
import { inspectSnapshot, SNAPSHOT_MAX_BYTES, type SnapshotInventory } from "./convex-snapshot-archive";

export type SnapshotRecord = {
  id: string; owner: string; connection: string; deploymentName: string; createdAt: string;
  ownerUid: string; connectionUid: string; connectionRevision: number;
  snapshotTimestamp: string; bytes: number; sha256: string; inventory: SnapshotInventory;
};
export type SnapshotImport = {
  id: string; owner: string; connection: string; deploymentName: string; snapshotId: string;
  ownerUid: string; connectionUid: string; connectionRevision: number;
  destinationBackupId: string; providerImportId: string; phase: string; createdAt: string;
  verified?: boolean; mismatchedTables?: string[];
};
const root = path.join(path.dirname(INFRA_STORE_PATH), "convex-snapshots");
const uuid = (id: string) => {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) throw new IntegrationError("invalid_snapshot_id");
  return id;
};

export async function snapshotConnectionBinding(owner: string, connection: string) {
  const state = await readIntegrationState(), selected = selectStoredConnection(state, "convex", { user: owner, connection });
  return { ownerUid: state.users[selected.user].uid, connectionUid: selected.connection.uid, connectionRevision: selected.connection.revision };
}

export async function snapshotRoot() {
  await fs.mkdir(root, { recursive: true, mode: 0o700 });
  const stat = await fs.lstat(root);
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.mode & 0o077 || (process.getuid && stat.uid !== process.getuid())) throw new IntegrationError("unsafe_snapshot_store");
  return root;
}

async function privateRead(filename: string, max: number): Promise<Buffer> {
  const handle = await fs.open(filename, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > max || stat.mode & 0o077 || (process.getuid && stat.uid !== process.getuid())) throw new IntegrationError("unsafe_snapshot_store");
    return await handle.readFile();
  } finally { await handle.close(); }
}

export async function writeSnapshotRecord(record: SnapshotRecord | SnapshotImport, kind: "snapshot" | "import") {
  const dir = await snapshotRoot(), target = path.join(dir, uuid(record.id) + "." + kind + ".json");
  const pinned = await pinSecurityStorePath(target, { durable: true });
  const temporary = pinned.file + "." + randomUUID() + ".tmp";
  let handle;
  try {
    handle = await fs.open(temporary, "wx", 0o600);
    await handle.writeFile(JSON.stringify(record));
    await handle.sync();
    await handle.close(); handle = undefined;
    await fs.rename(temporary, pinned.file);
    await pinned.directory.sync();
  } finally {
    await handle?.close().catch(() => undefined);
    await fs.unlink(temporary).catch(() => undefined);
    await pinned.directory.close();
  }
}

export async function readSnapshotRecord<T extends SnapshotRecord | SnapshotImport>(owner: string, id: string, kind: "snapshot" | "import"): Promise<T> {
  const dir = await snapshotRoot();
  try {
    const raw = JSON.parse((await privateRead(path.join(dir, uuid(id) + "." + kind + ".json"), 2 * 1024 * 1024)).toString("utf8")) as T;
    const state = await readIntegrationState(), current = state.users[identity(owner, "user")];
    if (raw.id !== id || !current || raw.ownerUid !== current.uid) throw new IntegrationError("snapshot_not_found", 404);
    return raw;
  } catch (error) {
    if (error instanceof IntegrationError) throw error;
    throw new IntegrationError("snapshot_not_found", 404);
  }
}

export async function withSnapshotImportLock<T>(owner: string, id: string, fn: (record: SnapshotImport) => Promise<T>) {
  const selected = await readSnapshotRecord<SnapshotImport>(owner, id, "import");
  return withSecurityStoreLock(path.join(await snapshotRoot(), uuid(selected.id) + ".import.json"), async () =>
    fn(await readSnapshotRecord<SnapshotImport>(owner, selected.id, "import")));
}

export async function saveSnapshot(input: Omit<SnapshotRecord, "id" | "bytes" | "sha256" | "inventory" | "createdAt" | "ownerUid" | "connectionUid" | "connectionRevision">, bytes: Buffer) {
  const inventory = inspectSnapshot(bytes), id = randomUUID(), dir = await snapshotRoot();
  const binding = await snapshotConnectionBinding(input.owner, input.connection);
  const record: SnapshotRecord = { ...input, ...binding, id, bytes: bytes.length, inventory, createdAt: new Date().toISOString(), sha256: createHash("sha256").update(bytes).digest("hex") };
  await fs.writeFile(path.join(dir, id + ".zip"), bytes, { mode: 0o600, flag: "wx" });
  await writeSnapshotRecord(record, "snapshot");
  return record;
}

export async function loadSnapshot(owner: string, id: string) {
  const record = await readSnapshotRecord<SnapshotRecord>(owner, id, "snapshot");
  const bytes = await privateRead(path.join(await snapshotRoot(), uuid(id) + ".zip"), SNAPSHOT_MAX_BYTES);
  if (bytes.length !== record.bytes || createHash("sha256").update(bytes).digest("hex") !== record.sha256) throw new IntegrationError("snapshot_checksum_mismatch");
  return { record, bytes };
}

export async function listSnapshots(owner: string) {
  identity(owner, "user");
  const names = (await fs.readdir(await snapshotRoot())).filter(name => name.endsWith(".snapshot.json"));
  if (names.length > 1000) throw new IntegrationError("snapshot_inventory_limit");
  const records: SnapshotRecord[] = [];
  for (const name of names) {
    try { records.push(await readSnapshotRecord<SnapshotRecord>(owner, name.slice(0, -".snapshot.json".length), "snapshot")); }
    catch (error) { if (!(error instanceof IntegrationError) || error.code !== "snapshot_not_found") throw error; }
  }
  return records.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function listSnapshotImports(owner: string) {
  identity(owner, "user");
  const names = (await fs.readdir(await snapshotRoot())).filter(name => name.endsWith(".import.json"));
  if (names.length > 1000) throw new IntegrationError("snapshot_inventory_limit");
  const records: SnapshotImport[] = [];
  for (const name of names) {
    try { records.push(await readSnapshotRecord<SnapshotImport>(owner, name.slice(0, -".import.json".length), "import")); }
    catch (error) { if (!(error instanceof IntegrationError) || error.code !== "snapshot_not_found") throw error; }
  }
  return records.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
