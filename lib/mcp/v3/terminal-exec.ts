import { readFileSync } from "node:fs";
import type { CapabilityActionSpec } from "@/lib/capabilities/v3-types";
import { V3ActionError } from "@/lib/capabilities/response";
import { fromLegacyTool, pickStr } from "./legacy-delegate";

const str = (description: string) => ({ type: "string", description });
const num = (description: string) => ({ type: "number", description });

const TARGET_PROPS = {
  target: str("Target selector. Defaults to local; must match this runtime."),
  privilege: str("Privilege selector. Only user is accepted; admin is always refused."),
};

export function detectRuntimeTarget(): "wsl" | "linux" | "darwin" | "win32" {
  if (process.platform === "win32") return "win32";
  if (process.platform === "darwin") return "darwin";
  if (process.platform === "linux") {
    try {
      const version = readFileSync("/proc/version", "utf8").toLowerCase();
      if (version.includes("microsoft") || version.includes("wsl")) return "wsl";
    } catch {
      // /proc/version is unavailable in some sandboxes; fall through as linux.
    }
    return "linux";
  }
  return "linux";
}

export function assertTargetAndPrivilege(args: Record<string, unknown>): void {
  const privilege = args.privilege;
  if (privilege !== undefined) {
    if (privilege === "admin") {
      throw new V3ActionError(
        "PERMISSION_DENIED",
        "Administrative privilege requires explicit server-side authorization and cannot be granted via tool argument.",
      );
    }
    if (privilege !== "user") throw new V3ActionError("INVALID_ARGUMENT", "privilege must be \"user\"");
  }
  const rawTarget = args.target;
  if (rawTarget !== undefined && (typeof rawTarget !== "string" || !rawTarget.length)) {
    throw new V3ActionError("INVALID_ARGUMENT", "target must be a non-empty string");
  }
  const target = typeof rawTarget === "string" ? rawTarget : "local";
  const runtime = detectRuntimeTarget();
  if (target !== "local" && target !== runtime) {
    throw new V3ActionError(
      "TARGET_UNAVAILABLE",
      `TARGET_UNAVAILABLE: target "${target}" is unavailable on this runtime (${runtime})`,
      { details: { target, runtime } },
    );
  }
}

function commandArgs(id: string, args: Record<string, unknown>) {
  assertTargetAndPrivilege(args);
  const command = pickStr(args, "command");
  if (!command) throw new V3ActionError("MISSING_ARGUMENT", `${id} needs { command }`, { protocolError: true });
  const cwd = pickStr(args, "cwd", "path");
  const timeoutMs =
    typeof args.timeout_ms === "number" ? args.timeout_ms :
      typeof args.timeoutMs === "number" ? args.timeoutMs : undefined;
  return {
    command,
    ...(cwd ? { cwd } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
  };
}

function jobIdArgs(id: string, args: Record<string, unknown>) {
  assertTargetAndPrivilege(args);
  const jobId = pickStr(args, "job_id", "id");
  if (!jobId) throw new V3ActionError("MISSING_ARGUMENT", `${id} needs { job_id }`, { protocolError: true });
  return { job_id: jobId };
}

function ptyArgs(id: string, action: "open" | "write" | "read" | "close" | "list", args: Record<string, unknown>) {
  assertTargetAndPrivilege(args);
  const out: Record<string, unknown> = { action };
  if (action === "list") return out;
  if (action === "open") {
    const cwd = pickStr(args, "cwd", "path");
    if (cwd) out.cwd = cwd;
    if (typeof args.cols === "number") out.cols = args.cols;
    if (typeof args.rows === "number") out.rows = args.rows;
    return out;
  }
  const sessionId = pickStr(args, "session_id", "sessionId", "id");
  if (!sessionId) throw new V3ActionError("MISSING_ARGUMENT", `${id} needs { session_id }`, { protocolError: true });
  out.sessionId = sessionId;
  if (action === "write") {
    const data = typeof args.data === "string" ? args.data : typeof args.input === "string" ? args.input : undefined;
    if (data === undefined) throw new V3ActionError("MISSING_ARGUMENT", `${id} needs { input }`, { protocolError: true });
    out.data = data;
  }
  if (action === "read") {
    if (typeof args.max_bytes === "number") out.max_bytes = args.max_bytes;
    if (typeof args.since_offset === "number") out.since_offset = args.since_offset;
  }
  return out;
}

const PTY_SESSION_PROPS = {
  session_id: str("Terminal session identifier."),
  sessionId: str("Session identifier alias."),
  id: str("Session identifier alias."),
};

export const TERMINAL_EXEC_ACTIONS: CapabilityActionSpec[] = [
  fromLegacyTool({
    id: "terminal.execute",
    action: "execute",
    legacyName: "exec_run",
    description: "Run one bounded shell command as the owner on the validated local target.",
    required: ["command"],
    properties: { command: str("Shell command line."), cwd: str("Working directory."), path: str("Working directory alias."), timeout_ms: num("Shorter timeout in milliseconds. The limit is 30000."), ...TARGET_PROPS },
    mapArgs: (args) => commandArgs("terminal.execute", args),
  }),
  fromLegacyTool({
    id: "terminal.job.start",
    action: "job.start",
    legacyName: "exec_job_start",
    description: "Start one bounded asynchronous shell job on the validated local target.",
    required: ["command"],
    properties: { command: str("Shell command line."), cwd: str("Working directory."), path: str("Working directory alias."), timeout_ms: num("Accepted but unused. Jobs stop after 20 minutes."), ...TARGET_PROPS },
    mapArgs: (args) => commandArgs("terminal.job.start", args),
  }),
  fromLegacyTool({
    id: "terminal.job.status",
    action: "job.status",
    legacyName: "exec_job_status",
    description: "Read state and bounded output for one asynchronous job owned by this client.",
    properties: { job_id: str("Job identifier."), id: str("Job identifier alias."), ...TARGET_PROPS },
    mapArgs: (args) => jobIdArgs("terminal.job.status", args),
  }),
  fromLegacyTool({
    id: "terminal.job.cancel",
    action: "job.cancel",
    legacyName: "exec_job_cancel",
    description: "Cancel one running asynchronous job owned by this client.",
    properties: { job_id: str("Job identifier."), id: str("Job identifier alias."), ...TARGET_PROPS },
    mapArgs: (args) => jobIdArgs("terminal.job.cancel", args),
  }),
  fromLegacyTool({
    id: "terminal.pty.open",
    action: "pty.open",
    legacyName: "pty_session",
    claimLegacyAlias: true,
    description: "Open an interactive PTY session with bounded dimensions on the validated local target.",
    properties: { cwd: str("Working directory."), path: str("Working directory alias."), cols: num("Columns."), rows: num("Rows."), ...TARGET_PROPS },
    mapArgs: (args) => ptyArgs("terminal.pty.open", "open", args),
  }),
  fromLegacyTool({
    id: "terminal.pty.write",
    action: "pty.write",
    legacyName: "pty_session",
    claimLegacyAlias: false,
    description: "Write bounded input bytes to one owned PTY session.",
    properties: { ...PTY_SESSION_PROPS, input: str("Input text or bytes."), data: str("Input alias."), ...TARGET_PROPS },
    mapArgs: (args) => ptyArgs("terminal.pty.write", "write", args),
  }),
  fromLegacyTool({
    id: "terminal.pty.read",
    action: "pty.read",
    legacyName: "pty_session",
    claimLegacyAlias: false,
    description: "Read bounded output from one owned PTY session using an absolute offset.",
    properties: { ...PTY_SESSION_PROPS, max_bytes: num("Maximum bytes."), since_offset: num("Replay offset."), ...TARGET_PROPS },
    mapArgs: (args) => ptyArgs("terminal.pty.read", "read", args),
  }),
  fromLegacyTool({
    id: "terminal.pty.close",
    action: "pty.close",
    legacyName: "pty_session",
    claimLegacyAlias: false,
    description: "Close one owned PTY session.",
    properties: { ...PTY_SESSION_PROPS, ...TARGET_PROPS },
    mapArgs: (args) => ptyArgs("terminal.pty.close", "close", args),
  }),
  fromLegacyTool({
    id: "terminal.pty.list",
    action: "pty.list",
    legacyName: "pty_session",
    claimLegacyAlias: false,
    description: "List PTY sessions owned by the current principal.",
    properties: { ...TARGET_PROPS },
    mapArgs: (args) => ptyArgs("terminal.pty.list", "list", args),
  }),
];
