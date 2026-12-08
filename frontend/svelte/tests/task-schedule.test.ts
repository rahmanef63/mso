import assert from "node:assert/strict";
import test from "node:test";
import { buildScheduledWorkflow, isEditableCadence, nextRunText, scheduleLabel, timingFromConfig } from "../src/lib/workflows/task-schedule.ts";

test("a daily schedule wraps the selected workflow with an isolated manual entry and IANA zone", () => {
  const graph = buildScheduledWorkflow(" Daily checks ", { kind: "daily", time: "08:15", timezone: "Asia/Jakarta" }, {
    kind: "workflow", workflowId: "checks",
  });
  assert.equal(graph.name, "Daily checks");
  assert.equal(graph.status, "active");
  assert.deepEqual(graph.nodes[0].config, { mode: "cron", cron: "15 8 * * *", timezone: "Asia/Jakarta", dayMatch: "or" });
  assert.equal(scheduleLabel(graph.nodes[0].config), "Daily at 08:15 (Asia/Jakarta)");
  assert.deepEqual(graph.nodes[1].config, { workflowId: "checks", manualEntry: true, input: { $ref: "input" } });
});

test("agents are linked by completion, and sharing and artifact storage are explicit", () => {
  const action = {
    kind: "agents" as const, first: { seatId: "agent1", objective: "Collect" }, next: { seatId: "agent2", objective: "Review" },
    shareResult: true, saveReport: true,
  };
  const timing = { kind: "interval" as const, minutes: 45 };
  const graph = buildScheduledWorkflow("Report", timing, action);
  assert.equal(graph.nodes[1].config.requireCompletion, true);
  assert.deepEqual(graph.nodes[2].config.handoffContext, { $ref: "nodes.first.output.result" });
  assert.deepEqual(graph.nodes[3].config, { saveReport: true, value: { $ref: "nodes.next.output.result" } });
  assert.deepEqual(graph.edges.map(edge => [edge.source, edge.target]), [["when", "first"], ["first", "next"], ["next", "report"]]);
  const privateGraph = buildScheduledWorkflow("Report", timing, { ...action, shareResult: false, saveReport: false });
  assert.ok(!Object.hasOwn(privateGraph.nodes[2].config, "handoffContext"));
  assert.equal(privateGraph.nodes.length, 3);
});

test("one-time scheduling serializes an explicit instant and rejects invalid or past times", () => {
  const action = { kind: "workflow" as const, workflowId: "checks" };
  const graph = buildScheduledWorkflow("Once", { kind: "once", dateTime: "2099-04-12T15:45" }, action);
  assert.equal(graph.nodes[0].config.runAt, new Date("2099-04-12T15:45").toISOString());
  assert.equal(graph.nodes[0].config.missedPolicy, "run_once");
  assert.throws(() => buildScheduledWorkflow("Once", { kind: "once", dateTime: "2099-02-30T15:45" }, action), /valid future/);
  assert.throws(() => buildScheduledWorkflow("Once", { kind: "once", dateTime: "2000-01-01T15:45" }, action), /valid future/);
  assert.throws(() => buildScheduledWorkflow("Daily", { kind: "daily", time: "08:00", timezone: "unknown" }, action), /valid time zone/);
});

test("a saved cadence round-trips into editor values only when it is one this editor can restate", () => {
  assert.deepEqual(timingFromConfig({ mode: "cron", cron: "15 8 * * *", timezone: "Asia/Jakarta", dayMatch: "or" }),
    { kind: "daily", time: "08:15", timezone: "Asia/Jakarta" });
  assert.deepEqual(timingFromConfig({ mode: "interval", everyMinutes: 45 }), { kind: "interval", minutes: 45 });
  assert.deepEqual(timingFromConfig({ mode: "interval", cron: "0 9 * * *" }), { kind: "interval", minutes: 60 });
  assert.equal(isEditableCadence({ mode: "interval", everyMinutes: 5 }), true);
  // A cron this editor cannot express must not be silently rewritten by "edit".
  assert.equal(timingFromConfig({ mode: "cron", cron: "0 9 1 * 3", timezone: "UTC" }), null);
  assert.equal(isEditableCadence({ mode: "cron", cron: "0 9 1 * 3", timezone: "UTC" }), false);
});

test("a one-time cadence reopens in local device time, matching what was saved", () => {
  const saved = buildScheduledWorkflow("Once", { kind: "once", dateTime: "2099-04-12T15:45" }, { kind: "workflow", workflowId: "checks" });
  const timing = timingFromConfig(saved.nodes[0].config);
  assert.deepEqual(timing, { kind: "once", dateTime: "2099-04-12T15:45" });
  const rebuilt = buildScheduledWorkflow("Once", timing!, { kind: "workflow", workflowId: "checks" });
  assert.deepEqual(rebuilt.nodes[0].config, saved.nodes[0].config);
});

test("the next-run line never claims 'no further run' when the preview itself failed", () => {
  const base = { status: "active", disabled: false, previewFailed: false, at: null as string | null };
  assert.equal(nextRunText(base), "No further run for this cadence.");
  assert.equal(nextRunText({ ...base, previewFailed: true }), "Next run preview is unavailable. Refresh to try again.");
  assert.equal(nextRunText({ ...base, disabled: true }), "Paused, so nothing is scheduled.");
  assert.equal(nextRunText({ ...base, status: "draft" }), "Not scheduled while draft.");
  assert.match(nextRunText({ ...base, at: "2026-12-08T01:00:00.000Z" }), /^Next run .+\(preview of the saved cadence, not a scheduler claim\)\.$/);
  // A paused schedule reports paused even if the preview failed, because that is still the truth.
  assert.equal(nextRunText({ ...base, disabled: true, previewFailed: true }), "Paused, so nothing is scheduled.");
});
