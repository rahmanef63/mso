import { randomUUID } from "node:crypto";
import { convexDeploymentName } from "./convex-cloud-core";
import { exportConvexSnapshot } from "./convex-snapshot-export";
import { loadSnapshot, snapshotConnectionBinding, withSnapshotImportLock, writeSnapshotRecord, type SnapshotImport } from "./convex-snapshot-store";
import { snapshotSleep, withSnapshotClient, type SnapshotClient, type SnapshotDeps } from "./convex-snapshot-http";
import { IntegrationError } from "./identity";

export const SNAPSHOT_IMPORT_ACTIONS = ["deployment:data:view", "deployment:data:write", "deployment:backups:view", "deployment:backups:import", "deployment:functions:runInternalQueries"];
export const IMPORT_PHASES = ["uploaded", "waiting_for_confirmation", "in_progress", "completed", "failed"] as const;

export async function readImportPhase(client: SnapshotClient, id: string) {
  const result = await client.query("_system/cli/queryImport", { importId: id });
  const state = result.state as { state?: string } | undefined;
  if (!state?.state || !IMPORT_PHASES.includes(state.state as typeof IMPORT_PHASES[number])) throw new IntegrationError("invalid_snapshot_import_state", 502);
  return state.state;
}

/** Upload/parse only. Convex requireEmpty remains the write-time protection against concurrent data. */
export async function prepareConvexSnapshot(input: { owner: string; connection: string; deploymentName: string; snapshotId: string }, deps: SnapshotDeps = {}) {
  const deploymentName = convexDeploymentName(input.deploymentName);
  const snapshot = await loadSnapshot(input.owner, input.snapshotId);
  const binding = await snapshotConnectionBinding(input.owner, input.connection);
  if (snapshot.record.deploymentName === deploymentName) throw new IntegrationError("snapshot_source_is_destination", 409);
  const backup = await exportConvexSnapshot({ owner: input.owner, connection: input.connection, deploymentName }, deps);
  if (backup.inventory.rows || backup.inventory.files) throw new IntegrationError("snapshot_destination_not_empty", 409);
  return withSnapshotClient(deploymentName, SNAPSHOT_IMPORT_ACTIONS, async client => {
    const upload = await (await client.request("/api/import/start_upload", {})).json() as { uploadToken?: string };
    if (typeof upload.uploadToken !== "string" || upload.uploadToken.length > 4096) throw new IntegrationError("invalid_snapshot_upload_response", 502);
    const partTokens: unknown[] = [];
    for (let offset = 0; offset < snapshot.bytes.length; offset += 5 * 1024 * 1024) {
      const number = partTokens.length + 1;
      const part = await client.request("/api/import/upload_part?uploadToken=" + encodeURIComponent(upload.uploadToken) + "&partNumber=" + number, snapshot.bytes.subarray(offset, offset + 5 * 1024 * 1024));
      partTokens.push(await part.json());
    }
    const finished = await (await client.request("/api/import/finish_upload", { import: { mode: "requireEmpty", format: "zip" }, uploadToken: upload.uploadToken, partTokens })).json() as { importId?: string };
    if (typeof finished.importId !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(finished.importId)) throw new IntegrationError("invalid_snapshot_upload_response", 502);
    let record: SnapshotImport = { id: randomUUID(), owner: input.owner, connection: input.connection, deploymentName, ...binding, snapshotId: snapshot.record.id, destinationBackupId: backup.id, providerImportId: finished.importId, phase: "uploaded", createdAt: new Date().toISOString() };
    await writeSnapshotRecord(record, "import");
    for (let attempt = 0; attempt < 20; attempt++) {
      record = await withSnapshotImportLock(input.owner, record.id, async current => {
        if (current.phase === "uploaded") {
          current.phase = await readImportPhase(client, current.providerImportId);
          await writeSnapshotRecord(current, "import");
        }
        return current;
      });
      if (record.phase !== "uploaded") break;
      await snapshotSleep(deps)(1000);
    }
    return record;
  }, deps);
}
