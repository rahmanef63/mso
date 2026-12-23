// Client for scripts/pty-host.mjs. Used when the server itself is Bun: node-pty
// inside Bun exits 0 on SIGHUP before the shell can print a prompt.
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { IPty } from "node-pty";
import { childEnv } from "./child-env";
import { HostError } from "./host-error";

type ExitEvent = { exitCode: number; signal?: number };
type Session = {
  pid: number;
  cols: number;
  rows: number;
  data: Set<(chunk: string) => void>;
  exit: Set<(event: ExitEvent) => void>;
  buffered: string[];
  exitEvent: ExitEvent | null;
};

type Host = {
  proc: ChildProcessWithoutNullStreams;
  sessions: Map<string, Session>;
  buf: string;
};

const g = globalThis as { __osPtyNodeHost?: Host };
let nodeBin: string | undefined;
let seq = 0;

export function runningUnderBun(versions?: { bun?: string }): boolean {
  const bun = (versions ?? (process.versions as { bun?: string })).bun;
  return typeof bun === "string" && bun.length > 0;
}

function pathCandidates(): string[] {
  const name = process.platform === "win32" ? "node.exe" : "node";
  return (process.env.PATH || "").split(path.delimiter).filter(Boolean).map((dir) => path.join(dir, name));
}

export function nodeBinary(): string {
  if (nodeBin) return nodeBin;
  if (!runningUnderBun()) return (nodeBin = process.execPath);
  const listed = process.env.MSO_NODE_BINARY ? [process.env.MSO_NODE_BINARY] : pathCandidates();
  for (const candidate of listed) {
    if (!candidate || !existsSync(candidate)) continue;
    const probe = spawnSync(candidate, ["-p", "process.release.name"], { encoding: "utf8", timeout: 4000 });
    if (probe.status === 0 && probe.stdout.trim() === "node") return (nodeBin = candidate);
  }
  throw new HostError("Terminal needs Node on PATH. The PTY exits immediately when the server starts it under Bun.");
}

function hostScript(): string {
  return fileURLToPath(new URL("../../scripts/pty-host.mjs", import.meta.url));
}

function failAll(host: Host): void {
  for (const [id, session] of host.sessions) {
    const event = { exitCode: 1 as const };
    session.exitEvent = event;
    for (const listener of session.exit) listener(event);
    host.sessions.delete(id);
  }
}

function dispatch(host: Host, line: string): void {
  let msg: Record<string, unknown>;
  try {
    msg = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return;
  }
  const id = typeof msg.id === "string" ? msg.id : "";
  const session = id ? host.sessions.get(id) : undefined;
  if (!session) return;
  if (msg.ev === "opened" && typeof msg.pid === "number") session.pid = msg.pid;
  if (msg.ev === "data" && typeof msg.data === "string") {
    const text = Buffer.from(msg.data, "base64").toString("utf8");
    if (session.data.size === 0) session.buffered.push(text);
    else for (const listener of session.data) listener(text);
  }
  if (msg.ev === "exit" || msg.ev === "error") {
    const event: ExitEvent = {
      exitCode: typeof msg.exitCode === "number" ? msg.exitCode : 1,
      signal: typeof msg.signal === "number" ? msg.signal : undefined,
    };
    session.exitEvent = event;
    for (const listener of session.exit) listener(event);
    host.sessions.delete(id);
  }
}

function ingest(host: Host, chunk: string): void {
  host.buf += chunk;
  let nl = host.buf.indexOf("\n");
  while (nl >= 0) {
    const line = host.buf.slice(0, nl);
    host.buf = host.buf.slice(nl + 1);
    if (line) dispatch(host, line);
    nl = host.buf.indexOf("\n");
  }
}

/** A signalled child keeps `exitCode === null`; `signalCode` is what records it. */
function alive(host: Host): boolean {
  return host.proc.exitCode === null && host.proc.signalCode === null && !host.proc.killed;
}

/** Keystrokes can race the host's death. Its exit event reports the loss. */
function post(host: Host, message: Record<string, unknown>): void {
  if (alive(host) && host.proc.stdin.writable) host.proc.stdin.write(`${JSON.stringify(message)}\n`);
}

function ensureHost(): Host {
  const current = g.__osPtyNodeHost;
  if (current && alive(current)) return current;
  const proc = spawn(nodeBinary(), [hostScript()], {
    stdio: ["pipe", "pipe", "pipe"],
    env: childEnv(),
    windowsHide: true,
  });
  const host: Host = { proc, sessions: new Map(), buf: "" };
  proc.stdout.setEncoding("utf8");
  proc.stdout.on("data", (chunk: string) => ingest(host, chunk));
  proc.stderr.resume();
  proc.stdin.on("error", () => {}); // Unhandled, an EPIPE from a dead host is an uncaught exception.
  for (const event of ["error", "exit"]) proc.on(event, () => failAll(host));
  g.__osPtyNodeHost = host;
  return host;
}

export function stopPtyNodeHost(): void {
  const current = g.__osPtyNodeHost;
  if (!current) return;
  current.proc.kill();
  g.__osPtyNodeHost = undefined;
}

process.once("exit", () => { g.__osPtyNodeHost?.proc.kill("SIGKILL"); });

export function spawnNodeHostPty(
  file: string,
  args: string[],
  options: { name?: string; cols?: number; rows?: number; cwd?: string; env?: Record<string, string | undefined> },
): IPty {
  const host = ensureHost();
  if (!alive(host)) throw new HostError("Terminal host exited before the shell started.");
  const id = `p${++seq}`;
  const session: Session = {
    pid: -1,
    cols: options.cols ?? 80,
    rows: options.rows ?? 24,
    data: new Set(),
    exit: new Set(),
    buffered: [],
    exitEvent: null,
  };
  host.sessions.set(id, session);
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(options.env ?? {})) {
    if (typeof value === "string") env[key] = value;
  }
  post(host, {
    op: "open", id, shell: file, args, name: options.name ?? "xterm-256color",
    cols: session.cols, rows: session.rows, cwd: options.cwd, env,
  });
  return {
    get pid() { return session.pid; },
    get cols() { return session.cols; },
    get rows() { return session.rows; },
    process: file,
    handleFlowControl: false,
    onData(listener) {
      session.data.add(listener);
      const pending = session.buffered.splice(0);
      for (const chunk of pending) listener(chunk);
      return { dispose: () => { session.data.delete(listener); } };
    },
    onExit(listener) {
      session.exit.add(listener);
      if (session.exitEvent) listener(session.exitEvent);
      return { dispose: () => { session.exit.delete(listener); } };
    },
    resize(columns, rows) {
      session.cols = columns;
      session.rows = rows;
      post(host, { op: "resize", id, cols: columns, rows });
    },
    clear() {},
    write(data) {
      const text = typeof data === "string" ? data : Buffer.from(data).toString("utf8");
      post(host, { op: "write", id, data: Buffer.from(text, "utf8").toString("base64") });
    },
    kill(signal) {
      post(host, { op: "kill", id, signal });
    },
    pause() {},
    resume() {},
  };
}
