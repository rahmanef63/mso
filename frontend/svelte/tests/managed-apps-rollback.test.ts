// Rollback / restore-backup parity: the route that performs it, the payload it
// accepts, and the detail controller that re-reads state afterwards. Asserted
// against app/api/v1/managed-apps/[id]/update/handler.ts (`action: "rollback"`).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createAppDeckDetail } from "../src/lib/managed-apps/appdeck-detail.ts";
import { rollbackBackup } from "../src/lib/managed-apps/appdeck-api.ts";
import { backupsPayload, job, signal } from "./managed-apps-refactor-fixtures.ts";

test("rollback posts the snapshot id to the update route and unwraps the job", async () => {
  const seen: { url: string; init?: RequestInit }[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    seen.push({ url: String(input), init });
    return Response.json({ job: { ...job, kind: "restore", argv: [] } }, { status: 202 });
  };
  const started = await rollbackBackup("hermes", "20261121T190000Z", signal, fetcher);
  assert.equal(started.kind, "restore");
  assert.equal(seen.length, 1);
  assert.equal(seen[0]!.url, "/api/v1/managed-apps/hermes/update");
  assert.equal(seen[0]!.init?.method, "POST");
  assert.equal(seen[0]!.init?.credentials, "same-origin");
  assert.equal(seen[0]!.init?.cache, "no-store");
  assert.deepEqual(JSON.parse(String(seen[0]!.init?.body)), { action: "rollback", backupId: "20261121T190000Z" });
});

test("rollback sends a pin only when one was typed, and encodes the app id", async () => {
  const bodies: unknown[] = [];
  const urls: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    urls.push(String(input));
    bodies.push(JSON.parse(String(init?.body)));
    return Response.json({ job: { ...job, kind: "restore" } }, { status: 202 });
  };
  await rollbackBackup("openclaw", "snap-1", signal, fetcher);
  await rollbackBackup("openclaw", "snap-1", signal, fetcher, undefined, "v1.2.3");
  await rollbackBackup("a b/c", "snap-1", signal, fetcher, undefined, "   ");
  assert.deepEqual(bodies[0], { action: "rollback", backupId: "snap-1" });
  assert.deepEqual(bodies[1], { action: "rollback", backupId: "snap-1", pin: "v1.2.3" });
  assert.deepEqual(bodies[2], { action: "rollback", backupId: "snap-1" });
  assert.equal(urls[2], "/api/v1/managed-apps/a%20b%2Fc/update");
});

test("rollback refuses a non-job answer and a refused status without echoing the body", async () => {
  const noJob: typeof fetch = async () => Response.json({ status: { currentVersion: null } }, { status: 200 });
  await assert.rejects(rollbackBackup("hermes", "snap-1", signal, noJob), /job response is invalid/);
  const refused: typeof fetch = async () =>
    Response.json({ error: "unknown backup at /home/a/.mso/backups" }, { status: 400 });
  await assert.rejects(rollbackBackup("hermes", "snap-1", signal, refused), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.ok(!error.message.includes("/home/a"));
    assert.match(error.message, /400/);
    return true;
  });
});

test("detail controller restores a snapshot then re-reads backups and jobs", async () => {
  const calls: string[] = [];
  let state: Record<string, unknown> | null = null;
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push(`${init?.method ?? "GET"} ${url}`);
    if (url.endsWith("/update") && init?.method === "POST") {
      assert.deepEqual(JSON.parse(String(init.body)), { action: "rollback", backupId: "20261121T190000Z" });
      return Response.json({ job: { ...job, kind: "restore" } }, { status: 202 });
    }
    if (url.endsWith("/backups")) return Response.json(backupsPayload);
    return Response.json({ jobs: [{ ...job, kind: "restore" }] });
  };
  const ctrl = createAppDeckDetail("hermes", (next) => { state = next as unknown as Record<string, unknown>; }, { fetcher });
  ctrl.setTab("backups");
  await ctrl.loadTab("backups");
  const before = calls.length;
  await ctrl.restore("20261121T190000Z");
  assert.deepEqual(calls.slice(before), ["POST /api/v1/managed-apps/hermes/update", "GET /api/v1/managed-apps/hermes/backups"]);
  assert.equal(state!.busy, null);
  assert.match(String(state!.notice), /Restore job a{8} started/);
  assert.equal((state!.backups as { kind: string }).kind, "ready");
  assert.equal(state!.revision, 1);
  ctrl.dispose();
});

test("detail controller reports a refused restore without leaking the route body", async () => {
  let state: Record<string, unknown> | null = null;
  const fetcher: typeof fetch = async () =>
    Response.json({ error: "rollback is not supported for hermes at /home/a/.hermes" }, { status: 409 });
  const ctrl = createAppDeckDetail("hermes", (next) => { state = next as unknown as Record<string, unknown>; }, { fetcher });
  await ctrl.restore("20261121T190000Z");
  assert.match(String(state!.error), /busy or the operation was refused/);
  assert.ok(!String(state!.error).includes("/home/a"));
  ctrl.dispose();
});

test("an uninstall is followed until it ends, then the deck is re-read", async () => {
  let state: Record<string, unknown> = {};
  let status = "running";
  const fetcher: typeof fetch = async (_input, init) => init?.method === "POST"
    ? Response.json({ job: { ...job, kind: "uninstall", status: "running" } }, { status: 202 })
    : Response.json({ job: { ...job, kind: "uninstall", status }, jobs: [] });
  const ctrl = createAppDeckDetail("hermes", (next) => { state = next as unknown as Record<string, unknown>; }, { fetcher });
  await ctrl.uninstall();
  const tracked = () => state.trackedJob as { kind: string; status: string } | null;
  assert.deepEqual([tracked()?.kind, tracked()?.status], ["uninstall", "running"]);
  const revision = Number(state.revision);
  status = "succeeded";
  await ctrl.refreshJob();
  assert.equal(tracked()?.status, "succeeded");
  assert.equal(state.revision, revision + 1);
  ctrl.dispose();
});
