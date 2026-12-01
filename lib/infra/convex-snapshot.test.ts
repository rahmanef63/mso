import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { zip, zip64Footer } from "../../scripts/test-support/convex-snapshot";
import { inspectSnapshot } from "./convex-snapshot-archive";

const entries: [string, string][] = [
  ["_tables/documents.jsonl", ""],
  ["users/documents.jsonl", '{"_id":"user-fixture","email":"private@example.test"}\n'],
  ["lessonCompletions/documents.jsonl", '{"_id":"completion-fixture","userId":"user-fixture","completedAt":1}\n'],
  ["_components/betterAuth/account/documents.jsonl", '{"_id":"account-fixture","accessToken":"fixture-private-auth-value"}\n'],
  ["_storage/file-fixture", "synthetic-file-bytes"],
];
const full = () => zip(entries, true);
const empty = () => zip([["_tables/documents.jsonl", ""], ["users/documents.jsonl", ""]]);
let root: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "mso-snapshot-test-"));
  await fs.chmod(root, 0o700);
  process.env.OS_INFRA_STORE = path.join(root, "infra.json");
  vi.resetModules();
});
afterEach(async () => {
  delete process.env.OS_INFRA_STORE;
  await fs.rm(root, { recursive: true, force: true });
  vi.resetModules();
});

it("counts root and nested component documents while projecting only counts and hashes", () => {
  const report = inspectSnapshot(full());
  expect(report.rows).toBe(3); expect(report.files).toBe(1);
  expect(report.tables.map(table => table.name)).toContain("_components/betterAuth/account");
  expect(JSON.stringify(report)).not.toMatch(/private@example|fixture-private-auth|user-fixture|completion-fixture/);
  expect(inspectSnapshot(zip(entries)).tables).toEqual(report.tables);
});

it("compares content independent of JSON field and document order", () => {
  const first = zip([["_tables/documents.jsonl", ""], ["users/documents.jsonl", '{"_id":"a","name":"A"}\n{"_id":"b","name":"B"}\n']]);
  const second = zip([["_tables/documents.jsonl", ""], ["users/documents.jsonl", '{"name":"B","_id":"b"}\n{"name":"A","_id":"a"}\n']]);
  expect(inspectSnapshot(first)).toEqual(inspectSnapshot(second));
});

it("accepts the Convex ZIP64 footer and excludes its README from user file counts", () => {
  const archive = zip64Footer(zip([...entries, ["README.md", "Convex snapshot export metadata"], ["users/generated_schema.jsonl", "metadata"]], true, true));
  expect(inspectSnapshot(archive)).toEqual(inspectSnapshot(full()));
  const broken = Buffer.from(archive); broken.writeUInt32LE(2, broken.length - 26);
  expect(() => inspectSnapshot(broken)).toThrow("invalid_convex_snapshot");
});

it.each(["../escape", "/absolute", "nested/../escape", "windows\\escape"])("rejects unsafe archive names: %s", filename => {
  expect(() => inspectSnapshot(zip([["_tables/documents.jsonl", ""], [filename, "x"]]))).toThrow("invalid_convex_snapshot");
});

it("rejects corruption, duplicate names, repeated IDs and missing identity fields", () => {
  const corrupt = zip(entries); corrupt[30 + Buffer.byteLength(entries[0][0]) + 30 + Buffer.byteLength(entries[1][0])] ^= 1;
  expect(() => inspectSnapshot(corrupt)).toThrow("invalid_convex_snapshot");
  expect(() => inspectSnapshot(zip([entries[0], entries[0]]))).toThrow("invalid_convex_snapshot");
  expect(() => inspectSnapshot(zip([entries[0], ["users/documents.jsonl", '{"_id":"a"}\n{"_id":"a"}']]))).toThrow("invalid_convex_snapshot");
  expect(() => inspectSnapshot(zip([entries[0], ["users/documents.jsonl", '{"name":"no-id"}']]))).toThrow("invalid_convex_snapshot");
});

async function seeded() {
  const { integrationManage } = await import("./connection-manage");
  const { withIntegrationSelection } = await import("./connection-service");
  const { setInfraProvider } = await import("./store");
  await integrationManage({ action: "user.create", user: "alice", confirm: true });
  for (const connection of ["source", "destination"]) {
    await integrationManage({ action: "connection.create", user: "alice", provider: "convex", connection, source: "direct", authMethod: "team", confirm: true });
    await withIntegrationSelection({ user: "alice", connection }, () => setInfraProvider("convex", { teamToken: "synthetic-team-" + connection }));
  }
  return <T>(connection: string, fn: () => Promise<T>) => withIntegrationSelection({ user: "alice", connection }, fn);
}

function provider() {
  let target: Buffer = empty();
  let phase = "waiting_for_confirmation", performFailure = false;
  const calls: { url: string; body: Record<string, unknown> | undefined; auth: string | null }[] = [];
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input), binary = init?.body instanceof Uint8Array;
    const body = init?.body && !binary ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined;
    calls.push({ url, body, auth: new Headers(init?.headers).get("authorization") });
    if (url.endsWith("/create_deploy_key")) return json({ deployKey: "prod:" + url.split("/")[5] + "|fixture-deploy-key-value-1234567890" });
    if (url.endsWith("/delete_deploy_key")) return json({});
    if (url.endsWith("/api/deployment/url_for_key")) return json("https://" + String(body?.deployKey).split(":")[1].split("|")[0] + ".convex.cloud");
    if (url.includes("/api/export/request/zip")) return json({});
    if (url.endsWith("/api/query") && body?.path === "_system/cli/exports:getLatest") {
      const bytes = Buffer.alloc(8); bytes.writeBigInt64LE(BigInt(Date.now()) * 1000000n);
      return json({ status: "success", value: { state: "completed", start_ts: { $integer: bytes.toString("base64") } } });
    }
    if (url.includes("/api/export/zip/")) return new Response(new Uint8Array(url.includes("source-fixture") ? full() : target));
    if (url.endsWith("/api/import/start_upload")) return json({ uploadToken: "synthetic-upload" });
    if (url.includes("/api/import/upload_part")) return json({ part: "synthetic-part" });
    if (url.endsWith("/api/import/finish_upload")) return json({ importId: "synthetic-import" });
    if (url.endsWith("/api/query") && body?.path === "_system/cli/queryImport") return json({ status: "success", value: { state: { state: phase } } });
    if (url.endsWith("/api/perform_import")) {
      if (performFailure) throw new Error("fixture-provider-detail-containing-private-material");
      target = full(); phase = "completed"; return json({});
    }
    return json({}, 404);
  });
  return { calls, deps: { fetchImpl, sleep: async () => undefined }, setTarget: (data: Buffer) => { target = data; }, failCommit: () => { performFailure = true; } };
}

async function exported() {
  const select = await seeded(), api = provider();
  const { exportConvexSnapshot } = await import("./convex-snapshot-export");
  const record = await select("source", () => exportConvexSnapshot({ owner: "alice", connection: "source", deploymentName: "source-fixture-123" }, api.deps));
  return { select, api, record };
}

it("exports privately, records an ID/content baseline and revokes a one-hour scoped key", async () => {
  const { api, record } = await exported();
  expect(record.inventory.rows).toBe(3);
  const archive = path.join(root, "convex-snapshots", record.id + ".zip");
  expect((await fs.stat(archive)).mode & 0o777).toBe(0o600);
  expect((await fs.stat(path.dirname(archive))).mode & 0o777).toBe(0o700);
  const created = api.calls.find(call => call.url.endsWith("/create_deploy_key"))!;
  expect(created.auth).toBe("Bearer synthetic-team-source");
  expect(created.body?.allowedActions).not.toContain("deployment:data:write");
  expect(Number(created.body?.expiresAt)).toBeGreaterThan(Date.now() + 30 * 60000);
  expect(api.calls.filter(call => call.url.endsWith("/delete_deploy_key"))).toHaveLength(1);
  expect(JSON.stringify(record)).not.toContain("fixture-private-auth-value");
});

it("stages into an empty destination, commits once and proves every component, ID, field and file", async () => {
  const { select, api, record } = await exported();
  const { prepareConvexSnapshot } = await import("./convex-snapshot-prepare");
  const { commitConvexSnapshot, verifyConvexSnapshot } = await import("./convex-snapshot-jobs");
  const job = await select("destination", () => prepareConvexSnapshot({ owner: "alice", connection: "destination", deploymentName: "destination-fixture-123", snapshotId: record.id }, api.deps));
  expect(job.phase).toBe("waiting_for_confirmation");
  expect(api.calls.some(call => call.url.endsWith("/api/perform_import"))).toBe(false);
  const upload = api.calls.find(call => call.url.endsWith("/api/import/finish_upload"))!;
  expect(upload.body?.import).toEqual({ mode: "requireEmpty", format: "zip" });
  const input = { owner: "alice", connection: "destination", jobId: job.id };
  await expect(select("source", () => commitConvexSnapshot({ ...input, connection: "source", confirmation: "destination-fixture-123" }, api.deps))).rejects.toThrow("snapshot_connection_mismatch");
  await expect(select("destination", () => commitConvexSnapshot({ ...input, confirmation: "wrong-fixture-123" }, api.deps))).rejects.toThrow("snapshot_confirmation_mismatch");
  await select("destination", () => commitConvexSnapshot({ ...input, confirmation: "destination-fixture-123" }, api.deps));
  await expect(select("destination", () => commitConvexSnapshot({ ...input, confirmation: "destination-fixture-123" }, api.deps))).rejects.toThrow("snapshot_import_already_submitted");
  const verified = await select("destination", () => verifyConvexSnapshot(input, api.deps));
  expect(verified.verified).toBe(true); expect(verified.mismatchedTables).toEqual([]);
  expect(api.calls.filter(call => call.url.endsWith("/api/perform_import"))).toHaveLength(1);
  expect(api.calls.filter(call => call.url.endsWith("/create_deploy_key")).length).toBe(api.calls.filter(call => call.url.endsWith("/delete_deploy_key")).length);
});

it("rejects the source as a destination and rejects an occupied destination before upload", async () => {
  const { select, api, record } = await exported();
  const { prepareConvexSnapshot } = await import("./convex-snapshot-prepare");
  await expect(select("destination", () => prepareConvexSnapshot({ owner: "alice", connection: "destination", deploymentName: record.deploymentName, snapshotId: record.id }, api.deps))).rejects.toThrow("snapshot_source_is_destination");
  api.setTarget(full());
  await expect(select("destination", () => prepareConvexSnapshot({ owner: "alice", connection: "destination", deploymentName: "destination-fixture-123", snapshotId: record.id }, api.deps))).rejects.toThrow("snapshot_destination_not_empty");
  expect(api.calls.some(call => call.url.includes("/api/import/"))).toBe(false);
});

it("binds snapshots to the credential owner and verifies private archive bytes before import", async () => {
  const { record } = await exported();
  const { loadSnapshot } = await import("./convex-snapshot-store");
  await expect(loadSnapshot("bob", record.id)).rejects.toThrow("snapshot_not_found");
  await expect(loadSnapshot("alice", "../infra")).rejects.toThrow("invalid_snapshot_id");
  await fs.writeFile(path.join(root, "convex-snapshots", record.id + ".zip"), empty());
  await expect(loadSnapshot("alice", record.id)).rejects.toThrow("snapshot_checksum_mismatch");
});

it("does not retry an ambiguous import outcome and never returns a raw provider failure", async () => {
  const { select, api, record } = await exported();
  const { prepareConvexSnapshot } = await import("./convex-snapshot-prepare");
  const { commitConvexSnapshot, snapshotImportStatus } = await import("./convex-snapshot-jobs");
  const job = await select("destination", () => prepareConvexSnapshot({ owner: "alice", connection: "destination", deploymentName: "destination-fixture-123", snapshotId: record.id }, api.deps));
  const input = { owner: "alice", connection: "destination", jobId: job.id, confirmation: "destination-fixture-123" };
  api.failCommit();
  await expect(select("destination", () => commitConvexSnapshot(input, api.deps))).rejects.toThrow("snapshot_import_outcome_unknown_check_status");
  expect((await select("destination", () => snapshotImportStatus(input, api.deps))).phase).toBe("unknown");
  await expect(select("destination", () => commitConvexSnapshot(input, api.deps))).rejects.toThrow("snapshot_import_already_submitted");
});

it("invalidates prepared imports when the destination connection changes", async () => {
  const { select, api, record } = await exported();
  const { prepareConvexSnapshot } = await import("./convex-snapshot-prepare");
  const { commitConvexSnapshot } = await import("./convex-snapshot-jobs");
  const { setInfraProvider } = await import("./store");
  const job = await select("destination", () => prepareConvexSnapshot({ owner: "alice", connection: "destination", deploymentName: "destination-fixture-123", snapshotId: record.id }, api.deps));
  await select("destination", () => setInfraProvider("convex", { teamToken: "synthetic-rotated-destination" }));
  await expect(select("destination", () => commitConvexSnapshot({ owner: "alice", connection: "destination", jobId: job.id, confirmation: "destination-fixture-123" }, api.deps))).rejects.toThrow("snapshot_connection_changed_prepare_again");
  expect(api.calls.some(call => call.url.endsWith("/api/perform_import"))).toBe(false);
});

it("does not expose old snapshots to a recreated credential owner with the same name", async () => {
  const { record } = await exported();
  const { mutateIntegrationState } = await import("./connection-storage");
  const { loadSnapshot, listSnapshots } = await import("./convex-snapshot-store");
  await mutateIntegrationState(state => { state.users.alice.uid = "synthetic-recreated-owner"; });
  await expect(loadSnapshot("alice", record.id)).rejects.toThrow("snapshot_not_found");
  expect(await listSnapshots("alice")).toEqual([]);
});

it("detects changed learning fields even when IDs and counts still match", async () => {
  const { select, api, record } = await exported();
  const { prepareConvexSnapshot } = await import("./convex-snapshot-prepare");
  const { commitConvexSnapshot, verifyConvexSnapshot } = await import("./convex-snapshot-jobs");
  const job = await select("destination", () => prepareConvexSnapshot({ owner: "alice", connection: "destination", deploymentName: "destination-fixture-123", snapshotId: record.id }, api.deps));
  const input = { owner: "alice", connection: "destination", jobId: job.id };
  await select("destination", () => commitConvexSnapshot({ ...input, confirmation: "destination-fixture-123" }, api.deps));
  api.setTarget(zip(entries.map(([name, text]) => [name, text.replace('"completedAt":1', '"completedAt":2')])));
  const result = await select("destination", () => verifyConvexSnapshot(input, api.deps));
  expect(result.verified).toBe(false); expect(result.mismatchedTables).toEqual(["lessonCompletions"]);
});
