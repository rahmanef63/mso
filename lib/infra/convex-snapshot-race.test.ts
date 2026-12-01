import { afterEach, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { zip } from "../../scripts/test-support/convex-snapshot";
import type { SnapshotClient } from "./convex-snapshot-http";
import type { SnapshotImport } from "./convex-snapshot-store";

let root: string;
afterEach(async () => {
  delete process.env.OS_INFRA_STORE;
  vi.doUnmock("@/lib/security-store-lock");
  vi.doUnmock("./convex-snapshot-http");
  vi.doUnmock("./convex-snapshot-export");
  vi.resetModules();
  await fs.rm(root, { recursive: true, force: true });
});

it.each(["status", "prepare"])("serializes delayed %s observations with a disconnected commit", async operation => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "mso-snapshot-race-"));
  process.env.OS_INFRA_STORE = path.join(root, "infra.json");
  vi.resetModules();
  const observed = Promise.withResolvers<void>(), released = Promise.withResolvers<void>();
  let locks = 0, queries = 0;
  vi.doMock("@/lib/security-store-lock", async () => {
    const actual = await vi.importActual<typeof import("@/lib/security-store-lock")>("@/lib/security-store-lock");
    return { ...actual, withSecurityStoreLock: <T>(filename: string, fn: () => Promise<T>) => {
      if (filename.endsWith(".import.json") && ++locks === 2) released.resolve();
      return actual.withSecurityStoreLock(filename, fn);
    } };
  });
  const request = vi.fn(async (suffix: string) => {
    if (suffix === "/api/perform_import") throw new Error("synthetic disconnect");
    return new Response(JSON.stringify(suffix === "/api/import/start_upload" ? { uploadToken: "synthetic-upload" } :
      suffix === "/api/import/finish_upload" ? { importId: "synthetic-import" } : { part: "synthetic-part" }));
  });
  const client: SnapshotClient = { request, query: async () => {
    if (++queries === 1) { observed.resolve(); await released.promise; }
    return { state: { state: "waiting_for_confirmation" } };
  } };
  vi.doMock("./convex-snapshot-http", () => ({ withSnapshotClient: async (_name: string, _actions: string[], fn: (value: SnapshotClient) => Promise<unknown>) => fn(client), snapshotSleep: () => async () => undefined }));
  vi.doMock("./convex-snapshot-export", () => ({ exportConvexSnapshot: async () => ({ id: randomUUID(), inventory: { rows: 0, files: 0 } }) }));
  const { integrationManage } = await import("./connection-manage");
  const { withIntegrationSelection } = await import("./connection-service");
  const { setInfraProvider } = await import("./store");
  await integrationManage({ action: "user.create", user: "alice", confirm: true });
  for (const connection of ["source", "destination"]) {
    await integrationManage({ action: "connection.create", user: "alice", provider: "convex", connection, source: "direct", authMethod: "team", confirm: true });
    await withIntegrationSelection({ user: "alice", connection }, () => setInfraProvider("convex", { teamToken: "synthetic-team-" + connection }));
  }
  const store = await import("./convex-snapshot-store");
  const source = await store.saveSnapshot({ owner: "alice", connection: "source", deploymentName: "source-fixture-123", snapshotTimestamp: "1" }, zip([["_tables/documents.jsonl", ""], ["users/documents.jsonl", '{"_id":"user-fixture"}']]));
  let job: SnapshotImport = { id: randomUUID(), owner: "alice", connection: "destination", deploymentName: "destination-fixture-123", ...await store.snapshotConnectionBinding("alice", "destination"), snapshotId: source.id, destinationBackupId: randomUUID(), providerImportId: "synthetic-import", phase: "uploaded", createdAt: new Date().toISOString() };
  const { commitConvexSnapshot, snapshotImportStatus } = await import("./convex-snapshot-jobs");
  const { prepareConvexSnapshot } = await import("./convex-snapshot-prepare");
  if (operation === "status") await store.writeSnapshotRecord(job, "import");
  const pending = operation === "status" ? snapshotImportStatus({ owner: "alice", connection: "destination", jobId: job.id }) :
    prepareConvexSnapshot({ owner: "alice", connection: "destination", deploymentName: job.deploymentName, snapshotId: source.id });
  await observed.promise;
  if (operation === "prepare") [job] = await store.listSnapshotImports("alice");
  const input = { owner: "alice", connection: "destination", jobId: job.id, confirmation: job.deploymentName };
  const committed = commitConvexSnapshot(input).catch(error => { released.resolve(); return error; });
  const [result, error] = await Promise.all([pending, committed]);
  expect(error.message).toBe("snapshot_import_outcome_unknown_check_status");
  expect(["waiting_for_confirmation", "unknown"]).toContain(result.phase);
  expect((await store.readSnapshotRecord<SnapshotImport>("alice", job.id, "import")).phase).toBe("unknown");
  expect((await snapshotImportStatus(input)).phase).toBe("unknown");
  await expect(commitConvexSnapshot(input)).rejects.toThrow("snapshot_import_already_submitted");
  expect(request.mock.calls.filter(([suffix]) => suffix === "/api/perform_import")).toHaveLength(1);
});
