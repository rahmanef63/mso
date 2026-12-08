import { test } from "node:test";
import assert from "node:assert/strict";
import { executeSnapshot, readSnapshotConnections, readSnapshotSources, validateSnapshot, validateSnapshotJob, validateSnapshotList } from "../src/lib/integrations/convex-snapshots-api.ts";

const digest = "a".repeat(64), signal = () => new AbortController().signal;
const archive = { id: "snapshot-fixture", connection: "source", deploymentName: "source-fixture", createdAt: "2026-12-01T00:00:00Z", bytes: 42, sha256: digest,
  inventory: { tables: [{ name: "users", rows: 2, idsSha256: digest, contentSha256: digest }], rows: 2, files: 1, filesSha256: digest } };
const job = { id: "import-fixture", connection: "destination", deploymentName: "destination-fixture", snapshotId: archive.id,
  destinationBackupId: "backup-fixture", phase: "unknown", createdAt: archive.createdAt };

test("snapshot metadata projection retains inventory but drops server bindings and provider import material", () => {
  assert.deepEqual(validateSnapshot({ ...archive, ownerUid: "private-owner", values: { secret: "hidden" } }), archive);
  assert.deepEqual(validateSnapshotJob({ ...job, providerImportId: "private-reference", ownerUid: "private-owner" }), job);
  assert.deepEqual(validateSnapshotList({ snapshots: [archive], imports: [job] }), { snapshots: [archive], imports: [job] });
  assert.throws(() => validateSnapshot({ ...archive, inventory: { ...archive.inventory, rows: -1 } }), /response is invalid/);
  assert.throws(() => validateSnapshotJob({ ...job, phase: "retry-now" }), /response is invalid/);
});

test("snapshot execution binds an exact owner and connection through the normalized native transport", async () => {
  const selection = { user: "alice", connection: "destination" }, args = { jobId: job.id };
  const result = await executeSnapshot(selection, "convex.snapshot.status", args, signal(), async (url, init) => {
    assert.equal(url, "http://127.0.0.1:4005/api/v1/integrations");
    assert.equal(init?.credentials, "include"); assert.equal(init?.cache, "no-store");
    assert.equal(init?.referrerPolicy, "no-referrer");
    assert.deepEqual(JSON.parse(String(init?.body)), { mode: "execute", ...selection, provider: "convex", operation: "convex.snapshot.status", arguments: args, confirm: true });
    return Response.json({ identity: { id: "destination" }, result: job });
  }, { surface: "tauri-desktop", apiBaseOrigin: "http://127.0.0.1:4005" });
  assert.deepEqual(result, job);
});

test("ambiguous outcomes retain actionable status recovery while unknown provider detail stays hidden", async () => {
  await assert.rejects(executeSnapshot({ user: "alice", connection: "destination" }, "convex.snapshot.commit", {}, signal(), async () =>
    Response.json({ error: "snapshot_import_outcome_unknown_check_status" }, { status: 409 })), /Check the saved import status; do not submit it again/);
  await assert.rejects(executeSnapshot({ user: "alice", connection: "destination" }, "convex.snapshot.commit", {}, signal(), async () =>
    Response.json({ error: "private-provider-detail" }, { status: 502 })), error => error instanceof Error && !error.message.includes("private-provider") && /unavailable/.test(error.message));
});

test("connection choices stay within the exact owner and require direct cloud management credentials", async () => {
  const row = { user: "alice", id: "source", label: "Source", provider: "convex", source: "direct", authMethod: "team", scope: "account", isDefault: false, missing: [], state: "verified" };
  const rows = await readSnapshotConnections("alice", signal(), async url => {
    assert.equal(url, "/api/v1/integrations?view=snapshot&user=alice");
    return Response.json({ version: 2, user: "alice", resolution: "explicit", users: [], connections: [row,
      { ...row, user: "bob", id: "other-owner" }, { ...row, id: "self-hosted", authMethod: "admin" }, { ...row, id: "external", source: "native-mcp" }] });
  });
  assert.deepEqual(rows.map(item => item.id), ["source"]);
});

test("snapshot sources separate a deploy-key-only owner from a management-capable one", async () => {
  const row = { user: "alice", id: "source", label: "Source", provider: "convex", source: "direct", authMethod: "team", scope: "account", isDefault: false, missing: [], state: "verified" };
  const deployKey = { ...row, id: "deploy", label: "Prod deployment key", authMethod: "deployment", scope: "deployment" };
  const payload = Response.json({ version: 2, user: "alice", resolution: "explicit", users: [], connections: [row, deployKey,
    { ...row, user: "bob", id: "other-owner" }, { ...row, id: "self-hosted", authMethod: "admin" }, { ...row, id: "external", source: "native-mcp" }] });
  const sources = await readSnapshotSources("alice", signal(), async () => payload);
  assert.deepEqual(sources.eligible.map((item) => item.id), ["source"]);
  assert.deepEqual(sources.deployKeyOnly.map((item) => item.id), ["deploy"], "a deploy key is reported separately, never as an eligible source");
  const onlyKey = await readSnapshotSources("alice", signal(), async () => Response.json({
    version: 2, user: "alice", resolution: "explicit", users: [], connections: [deployKey] }));
  assert.deepEqual(onlyKey.eligible, [], "a deploy-key-only owner has no snapshot source");
  assert.deepEqual(onlyKey.deployKeyOnly.map((item) => item.id), ["deploy"]);
});
