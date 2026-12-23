import type { AssistantMessage, AssistantState, AssistantToolCall, EndpointStatus } from "./assistant-types.ts";

export const statusLabels = {
  running: "In progress", pending: "Pending", completed: "Completed", partial: "Partial",
  blocked: "Blocked", canceled: "Canceled", failed: "Failed", unknown: "Not confirmed",
  saved: "Saved", requested: "Requested", recorded: "Reply recorded", note: "Owner note",
};

type Status = keyof typeof statusLabels;
export type ObservedTurn = {
  id: string; promptId?: string; name: string; assignment: boolean; note: boolean;
  prompt: string; response: string; status: Status; taskId?: string; model?: string;
  sent?: number; updated?: number; steps: { name: string; status: Status }[];
};

function stateOf(message: AssistantMessage, active: boolean): Status {
  if (message.recipient?.kind === "peer" && message.error && message.status && ["running", "pending", "blocked"].includes(message.status)) return "unknown";
  if (message.status === "unknown") return "unknown";
  if (message.error && message.status !== "canceled" && message.status !== "blocked") return "failed";
  if (message.status && Object.hasOwn(statusLabels, message.status)) {
    return message.status as Status;
  }
  if (active) return "running";
  return message.role === "assistant" && message.text ? "recorded" : "unknown";
}

function steps(calls: AssistantToolCall[], profile: boolean) {
  const results = new Map<string, { name: string; status: Status }>();
  for (const call of calls) {
    // Earlier hosts stored SSE tool requests as done, without receiving an execution result.
    const status = call.status === "done" ? (profile ? "completed" : "requested")
      : call.status === "error" ? "failed" : call.status;
    results.set(call.id, { name: call.name, status });
  }
  return [...results.values()];
}

export function observedTurns(messages: AssistantMessage[], streaming = false): ObservedTurn[] {
  const turns: ObservedTurn[] = [];
  for (let i = 0; i < messages.length; i++) {
    const first = messages[i];
    const next = messages[i + 1];
    const prompt = first.role === "user" ? first : undefined;
    const hasReply = prompt && next?.role === "assistant" && prompt.recipient?.kind !== "owner"
      && (!prompt.taskId || !next.taskId || prompt.taskId === next.taskId)
      && (!prompt.recipient || !next.recipient || (prompt.recipient.kind === next.recipient.kind && prompt.recipient.id === next.recipient.id));
    const last = hasReply ? messages[++i] : first;
    const reply = last.role === "assistant" ? last : undefined;
    const target = last.recipient ?? prompt?.recipient;
    const profile = Boolean(reply?.profileName);
    const note = target?.kind === "owner";
    turns.push({
      id: last.id, promptId: prompt?.id, name: target?.label || last.profileName || "AI Alfa",
      assignment: !note && (profile || target?.kind === "agent" || target?.kind === "peer"), note,
      prompt: prompt?.text ?? "", response: reply?.text ?? "",
      status: note && !last.status && !last.error ? "note" : stateOf(last, streaming && i === messages.length - 1),
      sent: prompt?.createdAt, updated: last.updatedAt, model: last.model ?? prompt?.model,
      taskId: last.taskId ?? prompt?.taskId, steps: steps(reply?.toolCalls ?? [], profile),
    });
  }
  return turns;
}

export const confirmed = (status: Status) => status === "completed" || status === "failed";

export function assignmentCounts(messages: AssistantMessage[]): { assignments: number; reports: number } {
  const tasks = observedTurns(messages).filter(turn => turn.assignment);
  return {
    assignments: tasks.length,
    reports: tasks.reduce((n, turn) => n + turn.steps.filter(step => confirmed(step.status)).length, 0),
  };
}

type Activity = {
  id: string; kind: "assignment" | "note" | "message" | "report" | "tool" | "reply";
  turn: ObservedTurn; status: Status; detail: string; at?: number;
};

export function activityRows(turns: ObservedTurn[]) {
  const rows: Activity[] = [];
  for (const turn of turns) {
    if (turn.promptId) rows.push({
      id: "prompt:" + turn.promptId, kind: turn.note ? "note" : turn.assignment ? "assignment" : "message",
      turn, status: turn.status, detail: turn.prompt, at: turn.sent,
    });
    turn.steps.forEach((step, i) => rows.push({
      id: `step:${i}:${turn.id}`, kind: confirmed(step.status) ? "report" : "tool",
      turn, status: step.status, detail: step.name,
    }));
    if (turn.id !== turn.promptId) rows.push({
      id: "reply:" + turn.id, kind: "reply", turn, status: turn.status, detail: turn.response, at: turn.updated,
    });
  }
  return rows.reverse();
}

export type WorkspaceAgent = {
  name: string; state: string; detail: string; updated?: number; profileId?: string;
};

export function workspaceAgents(view: AssistantState): WorkspaceAgent[] {
  const rows: WorkspaceAgent[] = [];
  if (view.profilesStatus === "ready") {
    for (const p of view.profiles) {
      const model = [p.model.provider, p.model.model].filter(Boolean).join("/");
      rows.push({
        name: p.name, state: !p.enabled ? "Disabled" : p.id === view.activeProfileId ? "Selected" : "Enabled",
        detail: [`Saved profile · r${p.revision}`, model, p.runtime].filter(Boolean).join(" · "),
        ...(p.enabled ? { profileId: p.id } : {}),
      });
    }
  }
  if (view.localAgentsStatus === "ready" && view.sessionsStatus !== "loading") {
    for (const local of view.cockpit?.localAgents ?? []) {
      const live = local.status === "ready" || local.status === "idle" || local.status === "busy";
      rows.push({
        name: local.name, detail: "Local session", updated: local.lastSeenAt,
        state: live && !local.consumerConnected ? "No receiver" : local.status[0].toUpperCase() + local.status.slice(1),
      });
    }
  }
  return rows;
}

export function readState(status: EndpointStatus | undefined, noun: string): string {
  switch (status) {
    case "ready": return "";
    case "loading": return `Loading ${noun}…`;
    case "restricted": return `Sign in as the owner to view ${noun}.`;
    case "offline": return `MSO could not load ${noun}.`;
    default: return `Refresh to load ${noun}.`;
  }
}
