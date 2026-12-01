import { convexDeploymentName } from "./convex-cloud-core";
import { IntegrationError } from "./identity";
import { saveSnapshot, snapshotConnectionBinding } from "./convex-snapshot-store";
import { convexInteger, readSnapshotDownload, snapshotSleep, withSnapshotClient, type SnapshotDeps } from "./convex-snapshot-http";

export const SNAPSHOT_EXPORT_ACTIONS = ["deployment:backups:view", "deployment:backups:create", "deployment:backups:download", "deployment:data:view", "deployment:functions:runInternalQueries"];

export async function exportConvexSnapshot(input: { owner: string; connection: string; deploymentName: string }, deps: SnapshotDeps = {}) {
  const deploymentName = convexDeploymentName(input.deploymentName), requestedAt = Date.now();
  const binding = await snapshotConnectionBinding(input.owner, input.connection);
  return withSnapshotClient(deploymentName, SNAPSHOT_EXPORT_ACTIONS, async client => {
    await client.request("/api/export/request/zip?includeStorage=true", {});
    for (let attempt = 0; attempt < 30; attempt++) {
      const state = await client.query("_system/cli/exports:getLatest", {});
      if (state.state === "failed") throw new IntegrationError("convex_snapshot_export_failed", 502);
      if (state.state === "completed") {
        const timestamp = convexInteger(state.start_ts), millis = BigInt(timestamp) / 1000000n;
        if (millis < BigInt(requestedAt - 5000) || millis > BigInt(Date.now() + 30000)) throw new IntegrationError("snapshot_provenance_mismatch", 409);
        const bytes = await readSnapshotDownload(await client.request("/api/export/zip/" + timestamp));
        if (JSON.stringify(binding) !== JSON.stringify(await snapshotConnectionBinding(input.owner, input.connection))) throw new IntegrationError("snapshot_connection_changed_prepare_again", 409);
        return saveSnapshot({ ...input, deploymentName, snapshotTimestamp: timestamp }, bytes);
      }
      await snapshotSleep(deps)(1000);
    }
    throw new IntegrationError("snapshot_export_still_running", 409);
  }, deps);
}
