import type { WorkflowGraphDraft, WorkflowNode } from "./workflow-types.ts";

export type ScheduleTiming =
  | { kind: "once"; dateTime: string }
  | { kind: "daily"; time: string; timezone: string }
  | { kind: "interval"; minutes: number };
export type ScheduleAgent = { seatId: string; objective: string };
export type ScheduleAction =
  | { kind: "workflow"; workflowId: string }
  | { kind: "agents"; first: ScheduleAgent; next?: ScheduleAgent; shareResult: boolean; saveReport: boolean };

function scheduleConfig(timing: ScheduleTiming, now: number): Record<string, unknown> {
  if (timing.kind === "once") {
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(timing.dateTime);
    const at = new Date(timing.dateTime);
    const local = [at.getFullYear(), at.getMonth() + 1, at.getDate(), at.getHours(), at.getMinutes()];
    if (!match || !local.every((part, index) => part === Number(match[index + 1])) || at.getTime() <= now)
      throw new Error("Choose a valid future date and time in your device time zone.");
    return { mode: "runAt", runAt: at.toISOString(), missedPolicy: "run_once" };
  }
  if (timing.kind === "interval") {
    if (!Number.isInteger(timing.minutes) || timing.minutes < 1 || timing.minutes > 10080)
      throw new Error("Enter an interval from 1 to 10,080 minutes.");
    return { mode: "interval", everyMinutes: timing.minutes };
  }
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(timing.time);
  if (!match) throw new Error("Choose a time of day.");
  try { new Intl.DateTimeFormat("en", { timeZone: timing.timezone }).format(0); }
  catch { throw new Error("Choose a valid time zone, such as Asia/Jakarta."); }
  return { mode: "cron", cron: `${Number(match[2])} ${Number(match[1])} * * *`, timezone: timing.timezone, dayMatch: "or" };
}

const fromResult = (id: string) => ({ $ref: `nodes.${id}.output.result` });

export function buildScheduledWorkflow(name: string, timing: ScheduleTiming, action: ScheduleAction, now = Date.now()): WorkflowGraphDraft {
  name = name.trim();
  if (!name || name.length > 160) throw new Error("Enter a schedule name with up to 160 characters.");
  const nodes: WorkflowNode[] = [];
  function append(id: string, label: string, type: WorkflowNode["type"], config: Record<string, unknown>) {
    nodes.push({ id, name: label, type, config, position: { x: 48 + nodes.length * 240, y: 120 } });
  }
  append("when", "Scheduled time", "schedule", scheduleConfig(timing, now));
  if (action.kind === "workflow") {
    if (!action.workflowId) throw new Error("Choose a workflow.");
    append("then", "Run workflow", "subflow", { workflowId: action.workflowId, manualEntry: true, input: { $ref: "input" } });
  } else {
    const addAgent = (id: string, label: string, agent: ScheduleAgent, from?: string) => {
      const message = agent.objective.trim();
      if (!agent.seatId || !message || new TextEncoder().encode(message).length > 8192)
        throw new Error("Choose an agent and enter an objective of up to 8 KiB for each step.");
      append(id, label, "agent", {
        orgSeatId: agent.seatId, message, requireCompletion: true,
        ...(from && action.shareResult ? { handoffContext: fromResult(from) } : {}),
      });
    };
    addAgent("first", "First agent", action.first);
    if (action.next) addAgent("next", "Next agent", action.next, "first");
    if (action.saveReport) append("report", "Save result to Explorer", "output", {
      saveReport: true, value: fromResult(action.next ? "next" : "first"),
    });
  }
  return {
    name, description: "", status: "active", inputs: {}, nodes, metadata: { tags: ["task-scheduler"] },
    edges: nodes.slice(1).map((node, index) => ({ id: `step-${index + 1}`, source: nodes[index].id, target: node.id })),
  };
}

export function scheduleLabel(config: Record<string, unknown>, fallback = "UTC"): string {
  if (config.mode === "runAt" && typeof config.runAt === "string") return `Once on ${new Date(config.runAt).toLocaleString()}`;
  if (config.mode === "cron" && typeof config.cron === "string") {
    const daily = /^(\d{1,2}) (\d{1,2}) \* \* \*$/.exec(config.cron);
    const timezone = config.timezone || fallback;
    if (daily) return `Daily at ${daily[2].padStart(2, "0")}:${daily[1].padStart(2, "0")} (${timezone})`;
    return `Custom schedule (${timezone})`;
  }
  return config.everyMinutes === 1 ? "Every minute" : `Every ${config.everyMinutes ?? 60} minutes`;
}

export { scheduleConfig as scheduleConfigFor };

/** Editor values for a saved cadence, or null when the saved cron has no daily/time-of-day form. */
export function timingFromConfig(config: Record<string, unknown>): ScheduleTiming | null {
  if (config.mode === "runAt" && typeof config.runAt === "string") {
    const at = new Date(config.runAt);
    if (!Number.isFinite(at.getTime())) return null;
    const pad = (value: number) => String(value).padStart(2, "0");
    return { kind: "once", dateTime: `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}` };
  }
  if (config.mode === "cron" && typeof config.cron === "string") {
    const daily = /^(\d{1,2}) (\d{1,2}) \* \* \*$/.exec(config.cron);
    if (!daily) return null;
    return { kind: "daily", time: `${daily[2].padStart(2, "0")}:${daily[1].padStart(2, "0")}`, timezone: typeof config.timezone === "string" && config.timezone ? config.timezone : "UTC" };
  }
  const minutes = typeof config.everyMinutes === "number" ? config.everyMinutes : 60;
  return { kind: "interval", minutes };
}

/**
 * The row's next-run line. Kept pure so the wording for each state is testable: a failed preview
 * must not read as "no further run", which would be a claim the data does not support.
 */
export function nextRunText(input: { status: string; disabled: boolean; previewFailed: boolean; at: string | null }): string {
  if (input.status !== "active") return `Not scheduled while ${input.status}.`;
  if (input.disabled) return "Paused, so nothing is scheduled.";
  if (input.previewFailed) return "Next run preview is unavailable. Refresh to try again.";
  if (!input.at) return "No further run for this cadence.";
  return `Next run ${new Date(input.at).toLocaleString()} (preview of the saved cadence, not a scheduler claim).`;
}

/** True when the saved cadence is one this editor can round-trip without inventing a new one. */
export const isEditableCadence = (config: Record<string, unknown>) => timingFromConfig(config) !== null;
