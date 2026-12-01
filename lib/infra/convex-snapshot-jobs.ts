import { IntegrationError } from "./identity";
import { exportConvexSnapshot } from "./convex-snapshot-export";
import { readImportPhase, SNAPSHOT_IMPORT_ACTIONS } from "./convex-snapshot-prepare";
import { withSnapshotClient, type SnapshotDeps } from "./convex-snapshot-http";
import { loadSnapshot, readSnapshotRecord, snapshotConnectionBinding, withSnapshotImportLock, writeSnapshotRecord, type SnapshotImport } from "./convex-snapshot-store";

export type SnapshotJobInput = { owner: string; connection: string; jobId: string };

async function selectedJob(input: SnapshotJobInput, record: SnapshotImport) {
  if (record.connection !== input.connection) throw new IntegrationError("snapshot_connection_mismatch", 403);
  const binding = await snapshotConnectionBinding(input.owner, input.connection);
  if (record.connectionUid !== binding.connectionUid || record.connectionRevision !== binding.connectionRevision) throw new IntegrationError("snapshot_connection_changed_prepare_again", 409);
  const source = await readSnapshotRecord(input.owner, record.snapshotId, "snapshot");
  if (source.deploymentName === record.deploymentName) throw new IntegrationError("snapshot_source_is_destination", 409);
  return record;
}

function withSelectedJob<T>(input: SnapshotJobInput, fn: (record: SnapshotImport) => Promise<T>) {
  return withSnapshotImportLock(input.owner, input.jobId, async record => fn(await selectedJob(input, record)));
}

async function refreshImportStatus(record: SnapshotImport, deps: SnapshotDeps) {
  const phase = await withSnapshotClient(record.deploymentName, SNAPSHOT_IMPORT_ACTIONS.filter(action => action !== "deployment:data:write" && action !== "deployment:backups:import"), client => readImportPhase(client, record.providerImportId), deps);
  if (!["uploaded", "waiting_for_confirmation"].includes(record.phase) && ["uploaded", "waiting_for_confirmation"].includes(phase)) return record;
  if (record.phase !== phase) { record.phase = phase; await writeSnapshotRecord(record, "import"); }
  return record;
}

export async function snapshotImportStatus(input: SnapshotJobInput, deps: SnapshotDeps = {}) {
  return withSelectedJob(input, record => refreshImportStatus(record, deps));
}

export async function commitConvexSnapshot(input: SnapshotJobInput & { confirmation: string }, deps: SnapshotDeps = {}) {
  return withSelectedJob(input, async record => {
    if (input.confirmation !== record.deploymentName) throw new IntegrationError("snapshot_confirmation_mismatch", 403);
    if (!["uploaded", "waiting_for_confirmation"].includes(record.phase)) throw new IntegrationError("snapshot_import_already_submitted", 409);
    await loadSnapshot(input.owner, record.snapshotId);
    return withSnapshotClient(record.deploymentName, SNAPSHOT_IMPORT_ACTIONS, async client => {
      if (await readImportPhase(client, record.providerImportId) !== "waiting_for_confirmation") throw new IntegrationError("snapshot_preview_not_ready", 409);
      record.phase = "committing";
      await writeSnapshotRecord(record, "import");
      try {
        await client.request("/api/perform_import", { importId: record.providerImportId });
        record.phase = "in_progress";
        await writeSnapshotRecord(record, "import");
      } catch {
        record.phase = "unknown";
        await writeSnapshotRecord(record, "import");
        throw new IntegrationError("snapshot_import_outcome_unknown_check_status", 409);
      }
      return record;
    }, deps);
  });
}

export async function verifyConvexSnapshot(input: SnapshotJobInput, deps: SnapshotDeps = {}) {
  return withSelectedJob(input, async selected => {
    const record = await refreshImportStatus(selected, deps);
    if (record.phase !== "completed") throw new IntegrationError("snapshot_import_not_completed", 409);
    const expected = (await loadSnapshot(input.owner, record.snapshotId)).record;
    const actual = await exportConvexSnapshot({ owner: input.owner, connection: input.connection, deploymentName: record.deploymentName }, deps);
    const destination = new Map(actual.inventory.tables.map(table => [table.name, table]));
    const mismatches = expected.inventory.tables.filter(table => {
      const found = destination.get(table.name);
      return !found || table.rows !== found.rows || table.idsSha256 !== found.idsSha256 || table.contentSha256 !== found.contentSha256;
    }).map(table => table.name);
    const source = new Set(expected.inventory.tables.map(table => table.name));
    for (const table of actual.inventory.tables) if (!source.has(table.name) && table.rows) mismatches.push(table.name);
    if (expected.inventory.filesSha256 !== actual.inventory.filesSha256 || expected.inventory.files !== actual.inventory.files) mismatches.push("_storage/files");
    record.verified = !mismatches.length; record.mismatchedTables = mismatches;
    await writeSnapshotRecord(record, "import");
    return record;
  });
}
