import path from "node:path";
import { agentSessionsDir } from "@/lib/agent/session-paths";
import { withSecurityStoreLock } from "@/lib/security-store-lock";
import type { WorkflowGraphRun } from "@/lib/contracts/workflow-graph";
import { normalizeWorkflowRunAt } from "@/lib/contracts/workflow-schedule";

import { listWorkflowFiles, readWorkflowJson, removeWorkflowFile, workflowFileMtime, writeWorkflowFile } from "./private-file";

const MAX_RUN_BYTES = 1024 * 1024;
const MAX_RECEIPTS = 1000;

function root(): string { return path.join(agentSessionsDir(), ".workflow-graph-runs"); }
function file(owner: string, id: string): string {
  if (!/^[a-f0-9]{64}$/.test(owner) || !/^[a-f0-9]{32}$/.test(id)) throw new Error("invalid workflow graph run identity");
  return path.join(root(), owner, `${id}.json`);
}

export async function readWorkflowGraphRun(owner: string, id: string): Promise<WorkflowGraphRun | null> {
  try {
    const parsed = await readWorkflowJson(file(owner, id), MAX_RUN_BYTES, "workflow graph run") as WorkflowGraphRun;
    if (parsed.version !== 1 || parsed.owner !== owner || parsed.id !== id || !Array.isArray(parsed.nodes)) throw new Error("invalid workflow graph run");
    return parsed;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export type WorkflowScheduleClaim = {
  version: 1; owner: string; id: string; graphId: string; nodeId: string; scheduledAt: string;
  committedAt: string; updatedAt: string; phase: "intent_committed" | "run_finished"; runState: WorkflowGraphRun["state"];
};

export async function readWorkflowGraphScheduleClaim(owner: string, id: string): Promise<WorkflowScheduleClaim | null> {
  try {
    const claim = await readWorkflowJson(`${file(owner, id)}.schedule-claim`, 4096, "workflow schedule claim") as WorkflowScheduleClaim;
    if (claim.version !== 1 || claim.owner !== owner || claim.id !== id || typeof claim.graphId !== "string" || typeof claim.nodeId !== "string" || !["intent_committed", "run_finished"].includes(claim.phase)) throw new Error("invalid workflow schedule claim");
    normalizeWorkflowRunAt(claim.scheduledAt);
    return claim;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function recordScheduleClaim(run: WorkflowGraphRun): Promise<void> {
  if (run.trigger?.type !== "schedule" || run.trigger.scheduleMode !== "runAt") return;
  if (!run.trigger.nodeId) throw new Error("one-shot schedule requires a trigger node");
  const scheduledAt = normalizeWorkflowRunAt(run.trigger.scheduledAt), existing = await readWorkflowGraphScheduleClaim(run.owner, run.id);
  if (existing && (existing.graphId !== run.graphId || existing.nodeId !== run.trigger.nodeId || existing.scheduledAt !== scheduledAt)) throw new Error("workflow schedule claim identity changed");
  if (existing && run.state === "running") return;
  const claim: WorkflowScheduleClaim = {
    version: 1, owner: run.owner, id: run.id, graphId: run.graphId, nodeId: run.trigger.nodeId, scheduledAt,
    committedAt: existing?.committedAt ?? run.startedAt, updatedAt: run.updatedAt,
    phase: run.state === "running" ? "intent_committed" : "run_finished", runState: run.state,
  };
  await writeWorkflowFile(`${file(run.owner, run.id)}.schedule-claim`, JSON.stringify(claim), { durable: true });
}

/**
 * Each node output is bounded, but a wide graph can still add up to more than one receipt may hold.
 * Drop the largest stored outputs (explicit output nodes last) instead of failing the run: a write
 * that keeps failing would leave the receipt "running" after its side effects already happened.
 */
function receiptBody(run: WorkflowGraphRun): string {
  let body = JSON.stringify(run), excess = Buffer.byteLength(body) - MAX_RUN_BYTES;
  if (excess <= 0) return body;
  const omitted = { truncated: true, text: "Output omitted to keep this execution receipt within 1 MiB." };
  const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value) ?? "") - Buffer.byteLength(JSON.stringify(omitted));
  const rows = run.nodes.map((row) => ({ row, bytes: size(row.output) })).filter(({ bytes }) => bytes > 0)
    .sort((a, b) => Number(a.row.type === "output") - Number(b.row.type === "output") || b.bytes - a.bytes);
  for (const { row, bytes } of rows) {
    if (excess <= 0) break;
    row.output = omitted; excess -= bytes;
  }
  body = JSON.stringify(run);
  if (Buffer.byteLength(body) > MAX_RUN_BYTES) throw new Error("workflow graph run receipt exceeds 1 MiB");
  return body;
}

export async function writeWorkflowGraphRun(run: WorkflowGraphRun): Promise<void> {
  const body = receiptBody(run);
  // Retain the committed intent before dispatch, even when receipt retention removes the detailed run.
  await recordScheduleClaim(run);
  await writeWorkflowFile(file(run.owner, run.id), body);
}

export function lockWorkflowGraphRun<T>(owner: string, id: string, fn: () => Promise<T>): Promise<T> {
  return withSecurityStoreLock(file(owner, id), fn);
}

// Lock order: caller's run, then owner. Never acquire another run lock inside
// retention. Only terminal records are candidates, one-shot claims stay intact.
function withRetention<T>(owner: string, fn: () => Promise<T>) {
  const dir = path.dirname(file(owner, "0".repeat(32)));
  return withSecurityStoreLock(path.join(dir, ".retention"), fn);
}

async function reserveReceipt(owner: string): Promise<boolean> {
  const dir = path.dirname(file(owner, "0".repeat(32)));
  const names = (await listWorkflowFiles(dir)).filter(name => /^[a-f0-9]{32}\.json$/.test(name));
  let needed = names.length - MAX_RECEIPTS + 1;
  if (needed <= 0) return true;
  const receipts: Array<{ id: string; mtime: number }> = [];
  for (const name of names) {
    const id = name.slice(0, 32);
    const mtime = await workflowFileMtime(file(owner, id)).catch(() => null);
    if (mtime !== null) receipts.push({ id, mtime });
  }
  receipts.sort((a, b) => a.mtime - b.mtime);
  for (const { id } of receipts) {
    const row = await readWorkflowGraphRun(owner, id).catch(() => null);
    if (!row || !["completed", "completed_with_errors", "failed", "interrupted"].includes(row.state)) continue;
    try { await removeWorkflowFile(file(owner, id)); }
    catch { continue; }
    if (--needed <= 0) return true;
  }
  return false;
}

export async function pruneWorkflowGraphRuns(owner: string): Promise<void> {
  await withRetention(owner, async () => { await reserveReceipt(owner); });
}

export async function createWorkflowGraphRun(run: WorkflowGraphRun): Promise<void> {
  await withRetention(run.owner, async () => {
    if (!await reserveReceipt(run.owner)) throw new Error("workflow receipt capacity exhausted");
    await writeWorkflowGraphRun(run);
  });
}

export function publicWorkflowGraphRun(run: WorkflowGraphRun) {
  const { owner: _owner, pid: _pid, instance: _instance, sessionId: _sessionId, fingerprint: _fingerprint, ancestry: _ancestry, runtimeInput: _runtimeInput, ...safe } = run;
  return { ...safe, pollAfterMs: run.state === "running" ? 1500 : 0 };
}

export async function deleteWorkflowGraphRun(owner: string, id: string) {
  return lockWorkflowGraphRun(owner, id, async () => {
    const existing = await readWorkflowGraphRun(owner, id);
    if (!existing) return { id, deleted: false as const };
    if (existing.state === "running") throw new Error("running workflow execution must be stopped before deletion");
    await removeWorkflowFile(file(owner, id));
    return { id, deleted: true as const };
  });
}

export type WorkflowGraphRunFilter = { graphId?: string; state?: WorkflowGraphRun["state"]; limit?: number; offset?: number };
export async function listWorkflowGraphRuns(owner: string, filter: WorkflowGraphRunFilter = {}) {
  const dir = path.dirname(file(owner, "0".repeat(32))), names = (await listWorkflowFiles(dir)).filter((name) => /^[a-f0-9]{32}\.json$/.test(name));
  const rows: WorkflowGraphRun[] = [];
  for (const name of names.slice(0, MAX_RECEIPTS)) {
    const row = await readWorkflowGraphRun(owner, name.slice(0, 32)).catch(() => null); if (!row) continue;
    if (filter.graphId && row.graphId !== filter.graphId) continue;
    if (filter.state && row.state !== filter.state) continue;
    rows.push(row);
  }
  rows.sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
  const offset = Math.max(0, Math.trunc(filter.offset ?? 0)), limit = Math.max(1, Math.min(100, Math.trunc(filter.limit ?? 30)));
  return { total: rows.length, runs: rows.slice(offset, offset + limit).map((run) => {
    const safe = publicWorkflowGraphRun(run);
    return { id: safe.id, graphId: safe.graphId, graphRevision: safe.graphRevision, graphName: safe.graphName, state: safe.state, startedAt: safe.startedAt, updatedAt: safe.updatedAt, finishedAt: safe.finishedAt, failedNodeId: safe.failedNodeId, failedNodeName: safe.failedNodeName, trigger: safe.trigger };
  }), nextOffset: offset + limit < rows.length ? offset + limit : undefined };
}
