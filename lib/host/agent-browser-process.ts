// One private browser per grant, in its own process group with its own home directory.
// The server never loads the browser driver and never opens a debugging port.
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { nodeBinary } from "./pty-node-host";

export type AgentBrowserReply = { ok: boolean; [key: string]: unknown };
export type AgentBrowserConfig = { origins: string[]; controls: Record<string, unknown>; storageState?: unknown };
export type AgentBrowserProcess = {
  call(message: Record<string, unknown>): Promise<AgentBrowserReply>;
  stop(): Promise<void>;
};
const START_MS = 30_000, CALL_MS = 20_000, KILL_GRACE_MS = 2_000, MAX_LINE = 256 * 1024;
const STOPPED: AgentBrowserReply = { ok: false, error: "browser_stopped", outcome: "unknown" };

/** Off unless the deployment names a browser made for this. The operator's Browser app is never a fallback. */
export function agentBrowserExecutable(): { path: string; engine: "chromium" | "firefox" } | null {
  const file = process.env.OS_AGENT_BROWSER_EXECUTABLE?.trim(), engine = process.env.OS_AGENT_BROWSER_ENGINE?.trim() || "chromium";
  if (!file || !path.isAbsolute(file) || (engine !== "chromium" && engine !== "firefox")) return null;
  return { path: file, engine };
}

export async function startAgentBrowser(config: AgentBrowserConfig): Promise<AgentBrowserProcess> {
  const executable = agentBrowserExecutable();
  if (!executable) throw new Error("agent browser is not configured");
  const home = await mkdtemp(path.join(os.tmpdir(), "mso-agent-browser-"));
  const worker = fileURLToPath(new URL("../../scripts/agent-browser-worker.mjs", import.meta.url));
  const child = spawn(nodeBinary(), [worker], {
    cwd: home, detached: true, stdio: ["pipe", "pipe", "ignore"],
    env: { HOME: home, TMPDIR: home, PATH: "/usr/local/bin:/usr/bin:/bin", LANG: "C.UTF-8" } as unknown as NodeJS.ProcessEnv,
  });
  const pending = new Map<number, (reply: AgentBrowserReply) => void>();
  let next = 0, ended = false;
  const settle = () => { ended = true; for (const resolve of pending.values()) resolve(STOPPED); pending.clear(); };
  const exited = new Promise<void>((resolve) => {
    const done = () => { settle(); void rm(home, { recursive: true, force: true }).catch(() => undefined).then(() => resolve()); };
    child.once("exit", done); child.once("error", done);
  });
  child.stdin.on("error", settle);
  createInterface({ input: child.stdout }).on("line", (line) => {
    if (line.length > MAX_LINE) return;
    try {
      const { n, reply } = JSON.parse(line) as { n: number; reply: AgentBrowserReply };
      pending.get(n)?.(reply); pending.delete(n);
    } catch { /* A line that is not a reply answers nothing; the call times out. */ }
  });
  const signal = (name: NodeJS.Signals) => { try { if (child.pid) process.kill(-child.pid, name); } catch { /* already gone */ } };
  const stop = async () => {
    settle();
    signal("SIGTERM");
    const timer = setTimeout(() => signal("SIGKILL"), KILL_GRACE_MS);
    await exited; clearTimeout(timer);
  };
  const send = (message: Record<string, unknown>, ms: number) => new Promise<AgentBrowserReply>((resolve) => {
    if (ended) return resolve({ ...STOPPED, outcome: "not_started" });
    const n = ++next, timer = setTimeout(() => { void stop(); }, ms);
    pending.set(n, (reply) => { clearTimeout(timer); resolve(reply); });
    child.stdin.write(JSON.stringify({ n, ...message }) + "\n");
  });
  const ready = await send({ start: { ...config, executable } }, START_MS);
  if (!ready.ok) { await stop(); throw new Error(typeof ready.error === "string" ? ready.error : "browser_start_failed"); }
  return { call: (message) => send(message, CALL_MS), stop };
}
