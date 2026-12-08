import { ApiError } from "../host-api.ts";
import { detectShellBridge } from "../shell-bridge.ts";
import { normalizeGraphDetail } from "./workflow-studio-api.ts";
import { workflowRequestJson } from "./workflow-runs-api.ts";
import type { WorkflowGraphDetail } from "./workflow-types.ts";

const isRecord = (row: unknown): row is Record<string, unknown> => !!row && typeof row === "object" && !Array.isArray(row);
export type ScheduleAgentChoice = { id: string; title: string; kind: string };
export type LocalAgentRow = { id: string; label: string; status: string; queuedCount: number; consumerConnected: boolean; standbyArmed: boolean };
export type LocalInboxRow = { id: string; senderLabel: string; text: string; intent: string; state: string; createdAt: string; executionState?: string };

function read(path: string, label: string, signal: AbortSignal) {
  return workflowRequestJson(path, { method: "GET" }, label, signal, fetch, detectShellBridge());
}

export async function readScheduleAgents(signal: AbortSignal): Promise<ScheduleAgentChoice[]> {
  const data = await read("/api/v1/organization?runtime=0", "Agent directory", signal);
  if (!isRecord(data) || !isRecord(data.chart) || !Array.isArray(data.chart.seats)) throw new ApiError("Agent directory response is invalid.", 502);
  return data.chart.seats.filter(isRecord).flatMap(row => {
    if (typeof row.id !== "string" || typeof row.title !== "string" || row.state !== "active" || row.seatMode === "inactive" || !isRecord(row.target)) return [];
    if (row.target.kind !== "a2a" && row.target.kind !== "local-agent") return [];
    return [{ id: row.id, title: row.title, kind: row.target.kind === "a2a" ? "A2A" : "local" }];
  });
}

export async function changeScheduleApi(graph: WorkflowGraphDetail, nodeId: string, disabled: boolean, signal: AbortSignal) {
  const payload = await workflowRequestJson("/api/v1/workflows", {
    method: "POST", body: {
      action: "schedule_toggle", graph_id: graph.id, expected_revision: graph.revision, node_id: nodeId, disabled,
    },
  }, "Change schedule", signal, fetch, detectShellBridge());
  if (!isRecord(payload)) throw new ApiError("Schedule response is invalid.", 502);
  return normalizeGraphDetail(payload.graph);
}

export async function changeScheduleCadenceApi(graph: WorkflowGraphDetail, nodeId: string, config: Record<string, unknown>, signal: AbortSignal) {
  const payload = await workflowRequestJson("/api/v1/workflows", {
    method: "POST", body: {
      action: "schedule_update", graph_id: graph.id, expected_revision: graph.revision, node_id: nodeId, config,
    },
  }, "Change schedule cadence", signal, fetch, detectShellBridge());
  if (!isRecord(payload)) throw new ApiError("Schedule response is invalid.", 502);
  return normalizeGraphDetail(payload.graph);
}

export async function readScheduleNextRuns(signal: AbortSignal): Promise<Record<string, Record<string, string | null>>> {
  const data = await read("/api/v1/workflows?schedule_next=1", "Next scheduled runs", signal);
  if (!isRecord(data) || !isRecord(data.next)) throw new ApiError("Next run response is invalid.", 502);
  const rows: Record<string, Record<string, string | null>> = {};
  for (const [graphId, value] of Object.entries(data.next)) {
    if (!isRecord(value)) continue;
    const row: Record<string, string | null> = {};
    for (const [nodeId, at] of Object.entries(value)) if (at === null || typeof at === "string") row[nodeId] = at;
    rows[graphId] = row;
  }
  return rows;
}

export async function readLocalAgentQueue(signal: AbortSignal): Promise<LocalAgentRow[]> {
  const data = await read("/api/v1/local-agents?includeOffline=1", "Local agents", signal);
  if (!isRecord(data) || !Array.isArray(data.agents)) throw new ApiError("Local agent response is invalid.", 502);
  return data.agents.filter(isRecord).flatMap(row => {
    const { id, label, status, queuedCount, consumerConnected, standbyArmed } = row;
    if (typeof id !== "string" || typeof label !== "string" || typeof status !== "string" ||
        typeof queuedCount !== "number" || typeof consumerConnected !== "boolean" || typeof standbyArmed !== "boolean") return [];
    return [{ id, label, status, queuedCount, consumerConnected, standbyArmed }];
  });
}

export async function readLocalInbox(id: string, signal: AbortSignal): Promise<LocalInboxRow[]> {
  const data = await read(`/api/v1/local-agents?inbox=1&includeRead=1&limit=50&session=${encodeURIComponent(id)}`, "Agent inbox", signal);
  if (!isRecord(data) || !Array.isArray(data.messages)) throw new ApiError("Local inbox response is invalid.", 502);
  return data.messages.filter(isRecord).flatMap(row => {
    const { id, senderLabel, text, intent, state, createdAt } = row;
    if (typeof id !== "string" || typeof senderLabel !== "string" || typeof text !== "string" ||
        typeof intent !== "string" || typeof state !== "string" || typeof createdAt !== "string") return [];
    const executionState = isRecord(row.execution) && typeof row.execution.state === "string" ? row.execution.state : undefined;
    return [{ id, senderLabel, text, intent, state, createdAt, executionState }];
  });
}
