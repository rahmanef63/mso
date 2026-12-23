import { test } from "node:test";
import assert from "node:assert/strict";
import { assignmentCounts, observedTurns, workspaceAgents, activityRows } from "../src/lib/assistant/assistant-observations.ts";
import { initialAssistantState } from "../src/lib/assistant/assistant-initial-state.ts";
import { readInspector, runSavedProfile } from "../src/lib/assistant/assistant-cockpit-api.ts";
import type { AssistantMessage } from "../src/lib/assistant/assistant-types.ts";
import { createCockpitFetcher, signal } from "./assistant-refactor-fixtures.ts";

const profile = { id: "agent-1", kind: "agent", label: "Reviewer" } as const;
const messages: AssistantMessage[] = [
  { id: "q1", role: "user", text: "Review the files", recipient: profile, createdAt: 100 },
  {
    id: "a1", role: "assistant", text: "Two files reviewed", recipient: profile, updatedAt: 115,
    profileName: profile.label, taskId: "run-1", status: "completed", model: "fixture/model",
    reasoning: "private", toolCalls: [
      { id: "call1", name: "fs_list", status: "done", input: { path: "private" } },
      { id: "call2", name: "fs_read", status: "done", detail: "private" },
    ],
  },
  { id: "q2", role: "user", text: "Check the project", recipient: profile, createdAt: 200 },
  {
    id: "a2", role: "assistant", text: "One check failed", recipient: profile, updatedAt: 215,
    profileName: profile.label, taskId: "run-2", status: "partial",
    toolCalls: [
      { id: "call1", name: "projects_list", status: "done" },
      { id: "call2", name: "project_get", status: "done" },
      { id: "call3", name: "vps_status", status: "error" },
    ],
  },
];

test("two assignments keep five distinct tool reports, including failure and repeated call IDs across turns", () => {
  assert.deepEqual(assignmentCounts(messages), { assignments: 2, reports: 5 });
  const turns = observedTurns(messages);
  assert.deepEqual(turns.map(t => [t.promptId, t.id, t.taskId, t.status, t.updated]), [
    ["q1", "a1", "run-1", "completed", 115],
    ["q2", "a2", "run-2", "partial", 215],
  ]);
  assert.equal(turns[0].model, "fixture/model");
  const events = activityRows(turns);
  assert.equal(events.filter(e => e.kind === "report").length, 5);
  assert.equal(events.filter(e => e.kind === "assignment").length, 2);
  assert.equal(new Set(events.map(e => e.id)).size, events.length);
  assert.equal(events[0].turn.id, "a2");
  assert.equal(events.filter(e => e.status === "failed").length, 1);
  assert.ok(!JSON.stringify(events).includes("private"));
});

test("owner notes, direct Alfa replies and unconfirmed tool requests never become agent reports", () => {
  const history: AssistantMessage[] = [
    { id: "note", role: "user", text: "Reminder", recipient: { kind: "owner", id: "self", label: "Owner" }, status: "saved" },
    { id: "what", role: "user", text: "What files?" },
    { id: "answer", role: "assistant", text: "Checking", toolCalls: [
      { id: "old", name: "fs_list", status: "done" },
      { id: "new", name: "fs_read", status: "requested" },
    ] },
  ];
  assert.deepEqual(assignmentCounts(history), { assignments: 0, reports: 0 });
  const [note, direct] = observedTurns(history, true);
  assert.equal(note.status, "saved");
  assert.equal(direct.status, "running");
  assert.deepEqual(direct.steps.map(step => step.status), ["requested", "requested"]);
  assert.equal(direct.updated, undefined);
});

test("unknown, interrupted and canceled turns stay distinct, with no stale stream or invented completion", () => {
  const turns = observedTurns([
    { id: "empty", role: "user", text: "Unanswered" },
    { id: "next", role: "user", text: "Interrupted", recipient: profile },
    { id: "fail", role: "assistant", text: "", status: "running", error: "internal info" },
    { id: "stop", role: "user", text: "Canceled", recipient: profile },
    { id: "stopped", role: "assistant", text: "", status: "canceled" },
  ]);
  assert.deepEqual(turns.map(t => t.status), ["unknown", "failed", "canceled"]);
  assert.ok(!JSON.stringify(turns).includes("internal info"));
});

test("the owner cockpit exposes only display metadata and never equates standby with a live receiver", async () => {
  const base = createCockpitFetcher();
  const snapshot = await readInspector(signal, async (url, init) => String(url).endsWith("alfa/cockpit")
    ? Response.json({ localAgents: [
      null, {}, { id: "l1", name: "Milo", consumerConnected: false, actionable: true, status: "ready",
        cwd: "private", lastSeenAt: "2026-12-10T18:00:00Z" },
      { id: "l2", name: "Lea", consumerConnected: true, actionable: true, status: "idle" },
    ] }) : base(url, init), { surface: "web", apiBaseOrigin: null });
  assert.equal(snapshot.cockpit?.localAgentCount, 2);
  assert.ok(!JSON.stringify(snapshot.cockpit).includes("private"));
  const view = { ...initialAssistantState(), ...snapshot };
  const agents = workspaceAgents(view);
  assert.equal(agents.find(a => a.name === "Milo")?.state, "No receiver");
  assert.equal(agents.find(a => a.name === "Lea")?.state, "Idle");
  assert.equal(agents.find(a => a.name === "Ops Reader")?.profileId, "p1");
  assert.equal(workspaceAgents({ ...view, localAgentsStatus: "restricted" }).some(a => a.name === "Lea"), false);
  assert.equal(workspaceAgents({ ...view, profilesStatus: "restricted" }).some(a => a.profileId), false);
});

test("an incomplete or mismatched run never yields a fabricated receipt and never retries", async () => {
  const request = { profileId: "p", profileRevision: 2, prompt: "Read host" };
  const result = { ...request, runId: "receipt", status: "partial", text: "Interrupted", rounds: 1, toolCalls: [] };
  for (const patch of [{ profileId: "other" }, { profileRevision: 3 }, { runId: "" }, { status: null },
    { toolCalls: [{ name: "fs_list" }] }, { rounds: "one" }, { toolCalls: null }]) {
    let calls = 0;
    await assert.rejects(runSavedProfile(request, signal, async () => {
      calls++;
      return Response.json({ ...result, ...patch });
    }), /could not confirm/);
    assert.equal(calls, 1);
  }
  assert.equal((await runSavedProfile(request, signal, async () => Response.json(result))).status, "partial");
});
