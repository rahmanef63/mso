import assert from "node:assert/strict";
import test from "node:test";
import { createAgentGroupController, type AgentGroupView } from "../src/lib/agent-group/agent-group-api.ts";
import { draftFrom, updateAgentGroup } from "../src/lib/agent-group/agent-group-mutations.ts";
import { createAgentVaultController, type AgentVaultViewState } from "../src/lib/agent-vault/agent-vault-api.ts";
import { createShellAppsController, type ShellAppsState } from "../src/lib/create-app/create-app-api.ts";

test("a slow group poll is allowed to finish and excludes overlapping reads", async () => {
  let reads = 0;
  let finish!: (response: Response) => void;
  const ctrl = createAgentGroupController(() => {}, async () => {
    if (++reads === 1) return Response.json({ groups: [], revision: 1 });
    return new Promise((resolve) => { finish = resolve; });
  });
  await ctrl.refresh();
  const firstPoll = ctrl.poll();
  assert.equal(await ctrl.poll(), false);
  assert.equal(reads, 2);
  finish(Response.json({ groups: [], revision: 2 }));
  assert.equal(await firstPoll, true);
  ctrl.dispose();
});

const time = "2026-12-15T08:00:00Z";
test("editing a group's public fields preserves its members' identities and existing routing", async () => {
  const member = { id: "m2", name: "Reviewer", profile: "reviewer", telegram: { user: "owner", connection: "fixture", target: "123" } };
  const group: AgentGroupView = {
    id: "fixture", name: "Review", maxRounds: 1, enabled: true, createdAt: time, updatedAt: time, members: [member], runs: [],
  };
  const draft = draftFrom(group);
  draft.name = "Review queue";
  draft.members.push({ name: "Writer", profile: "writer" });
  await updateAgentGroup(draft, 4, new AbortController().signal, async (_input, init) => {
    const request = JSON.parse(String(init?.body));
    assert.deepEqual(request.data.members, [member, { id: "m1", name: "Writer", profile: "writer" }]);
    return Response.json({ ...group, ...request.data });
  });
});

const notePath = (id: string) => `Snapshots/${id}/overview/status.md`;
const vault = (id: string) => ({
  schemaVersion: 1, current: id, root: "/fixture/vault", refreshedAt: time,
  project: { id: "fixture", name: "Fixture", path: "/fixture/repository" },
  snapshots: [{
    id, capturedAt: time, truncated: false, warnings: [],
    notes: [{ path: notePath(id), title: "Status", kind: "overview", source: "status.md" }],
  }],
});

test("sync keeps the open note when a new snapshot changes its path", async () => {
  const states: AgentVaultViewState[] = [];
  let synced = false;
  const ctrl = createAgentVaultController((state) => states.push(state), async (input, init) => {
    if (init?.method === "POST") {
      synced = true;
      assert.deepEqual(JSON.parse(String(init.body)), { project: "/fixture/repository" });
      return Response.json({ state: vault("new"), changed: true });
    }
    const path = new URL(String(input), "http://localhost").searchParams.get("note");
    const id = synced ? "new" : "old";
    if (path) assert.equal(path, notePath(id));
    return Response.json({ state: vault(id), ...(path ? { note: { path, content: "Status" } } : {}) });
  });
  await ctrl.load({ note: notePath("old") });
  await ctrl.sync();
  const view = states.at(-1);
  assert.equal(view?.kind, "ready");
  if (view?.kind === "ready") assert.equal(view.vault.note?.path, notePath("new"));
  ctrl.dispose();
});

test("a confirmed registration is distinguishable from a failed registry refresh", async () => {
  const states: ShellAppsState[] = [];
  let created = false;
  let mutations = 0;
  const app = { id: "fixture", title: "Fixture", description: "", url: "https://example.test/", mode: "tab" as const };
  const ctrl = createShellAppsController((state) => states.push(state), async (_input, init) => {
    if (init?.method === "POST") {
      mutations++;
      created = true;
      return Response.json({ id: app.id, revision: "2" });
    }
    if (created) return Response.json({}, { status: 503 });
    return Response.json({ schemaVersion: 1, revision: "1", configurable: true, apps: [] });
  });
  await ctrl.refresh();
  assert.equal(await ctrl.create(app), true);
  const state = states.at(-1);
  assert.equal(state?.kind, "error");
  if (state?.kind === "error") assert.match(state.message, /Registered app "fixture". Refresh/);
  assert.equal(await ctrl.create(app), false);
  assert.equal(mutations, 1);
  ctrl.dispose();
});
