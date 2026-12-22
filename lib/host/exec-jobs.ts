// SERVER-ONLY. Bounded asynchronous shell jobs for MCP operations that legitimately
// outlive exec_run's 30s request budget (tests/builds). Jobs are process-local,
// owner/workflow-bound, output-capped, runtime-capped, and disappear on restart.
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { StringDecoder } from "node:string_decoder";
import { childEnv } from "./child-env";
import { destructiveReason, resolveCwd } from "./exec";
import { HostError } from "./host-error";

const MAX_RUNTIME_MS = 20 * 60_000;
const MAX_OUTPUT_BYTES = 1_000_000;
const MAX_ACTIVE_PER_ACTOR = 4;
const RETAIN_MS = 30 * 60_000;
const MAX_FINISHED_PER_ACTOR = 32; // up to 2 MB of output each
const SHELL = process.platform === "win32" ? process.env.ComSpec || "cmd.exe" : "/bin/bash";

type JobState = "running" | "completed" | "failed" | "cancelled" | "refused";

type ExecJob = {
  id: string;
  actor: string;
  workflowId?: string;
  cwd: string;
  state: JobState;
  startedAt: string;
  finishedAt?: string;
  code?: number;
  signal?: string;
  stdout: string;
  stderr: string;
  stdoutBytes: number;
  stderrBytes: number;
  outputTruncated: boolean;
  child?: ChildProcess;
  timer?: NodeJS.Timeout;
};

const jobs = new Map<string, ExecJob>();
const ownerKey = (actor?: string) => actor || "mcp:anonymous";

function cleanup(now = Date.now()) {
  for (const [id, job] of jobs) {
    if (job.state === "running" || !job.finishedAt) continue;
    if (now - Date.parse(job.finishedAt) > RETAIN_MS) jobs.delete(id);
  }
}

/** Oldest first: a client polling its latest jobs never loses the one it waits for. */
function evictFinished(actor: string) {
  const finished = [...jobs.values()].filter((job) => job.actor === actor && job.finishedAt);
  for (const job of finished.slice(0, Math.max(0, finished.length - MAX_FINISHED_PER_ACTOR))) jobs.delete(job.id);
}

function append(job: ExecJob, stream: "stdout" | "stderr", decoder: StringDecoder, chunk: Buffer) {
  const bytesKey = stream === "stdout" ? "stdoutBytes" : "stderrBytes";
  const current = job[bytesKey];
  const remaining = Math.max(0, MAX_OUTPUT_BYTES - current);
  if (remaining > 0) job[stream] += decoder.write(chunk.subarray(0, remaining));
  job[bytesKey] = current + chunk.byteLength;
  if (chunk.byteLength > remaining) job.outputTruncated = true;
}

function publicJob(job: ExecJob) {
  return {
    id: job.id,
    state: job.state,
    cwd: job.cwd,
    workflowId: job.workflowId,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    code: job.code,
    signal: job.signal,
    stdout: job.stdout,
    stderr: job.stderr,
    outputTruncated: job.outputTruncated,
  };
}

function ownedJob(id: string, actor?: string, workflowId?: string): ExecJob {
  cleanup();
  const job = jobs.get(id);
  if (
    !job ||
    job.actor !== ownerKey(actor) ||
    (job.workflowId !== undefined && job.workflowId !== workflowId)
  ) {
    throw new HostError("Unknown exec job");
  }
  return job;
}

function terminate(job: ExecJob) {
  const child = job.child;
  if (!child) return;
  if (process.platform !== "win32" && child.pid) {
    try {
      process.kill(-child.pid, "SIGTERM");
      // Unconditional: the shell exiting says nothing about descendants that trapped
      // SIGTERM. An empty group answers ESRCH.
      setTimeout(() => {
        try { process.kill(-child.pid!, "SIGKILL"); } catch {}
      }, 2_000).unref();
      return;
    } catch {}
  }
  child.kill("SIGTERM");
}

export async function startExecJob(input: {
  command: string;
  artifactEnv?: Record<string, string>;
  cwd?: string;
  actor?: string;
  workflowId?: string;
}) {
  if (!input.command.trim()) throw new HostError("Empty command");
  const actor = ownerKey(input.actor);
  const cwd = await resolveCwd(input.cwd);
  // Count and register in one synchronous step, or parallel starts all pass the cap.
  cleanup();
  evictFinished(actor);
  const active = [...jobs.values()].filter((job) => job.actor === actor && job.state === "running").length;
  if (active >= MAX_ACTIVE_PER_ACTOR) {
    throw new HostError(`Too many active exec jobs (max ${MAX_ACTIVE_PER_ACTOR})`);
  }
  const blocked = destructiveReason(input.command);
  const job: ExecJob = {
    id: randomUUID(),
    actor,
    workflowId: input.workflowId,
    cwd,
    state: blocked ? "refused" : "running",
    startedAt: new Date().toISOString(),
    stdout: "",
    stderr: blocked ? `refused: ${blocked}` : "",
    stdoutBytes: 0,
    stderrBytes: 0,
    outputTruncated: false,
  };
  jobs.set(job.id, job);
  if (blocked) {
    job.code = 126;
    job.finishedAt = new Date().toISOString();
    return publicJob(job);
  }

  let child: ChildProcess;
  try {
    child = spawn(input.command, {
      cwd,
      env: { ...childEnv(), ...input.artifactEnv } as NodeJS.ProcessEnv,
      shell: SHELL,
      // Nobody can type into a job, so a command that reads stdin must see its end.
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
    });
  } catch {
    // NUL bytes and an oversized command line throw here instead of emitting `error`.
    jobs.delete(job.id);
    throw new HostError("The command could not be started");
  }
  job.child = child;
  for (const stream of ["stdout", "stderr"] as const) {
    const decoder = new StringDecoder("utf8");
    child[stream]?.on("data", (chunk: Buffer) => append(job, stream, decoder, chunk));
  }
  job.timer = setTimeout(() => {
    if (job.state !== "running") return;
    job.state = "failed";
    job.stderr += `${job.stderr ? "\n" : ""}[timed out after ${MAX_RUNTIME_MS / 60_000}m]`;
    terminate(job);
  }, MAX_RUNTIME_MS);
  child.on("error", (error) => {
    if (job.state === "running") job.state = "failed";
    job.stderr += `${job.stderr ? "\n" : ""}${error.message}`;
  });
  child.on("close", (code, signal) => {
    if (job.timer) clearTimeout(job.timer);
    job.child = undefined;
    job.timer = undefined;
    job.code = typeof code === "number" ? code : job.state === "cancelled" ? 130 : 1;
    job.signal = signal || undefined;
    if (job.state === "running") job.state = job.code === 0 ? "completed" : "failed";
    job.finishedAt = new Date().toISOString();
  });
  return publicJob(job);
}

export function getExecJob(id: string, actor?: string, workflowId?: string) {
  return publicJob(ownedJob(id, actor, workflowId));
}

export function cancelExecJob(id: string, actor?: string, workflowId?: string) {
  const job = ownedJob(id, actor, workflowId);
  if (job.state !== "running" || !job.child) return publicJob(job);
  job.state = "cancelled";
  terminate(job);
  return publicJob(job);
}
