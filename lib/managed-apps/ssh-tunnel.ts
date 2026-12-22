import { spawn, type ChildProcess } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { SshTunnelRecord, SshTunnelSnapshot, SshTunnelView } from "@/lib/contracts/remote-connect";
import { childEnv } from "@/lib/host/child-env";
import { redact } from "./redact";
import { commandExists } from "./runner";
import { buildSshTunnelArgv, resolveSshKey, SAFE_HOST, SAFE_USER } from "./ssh-tunnel-argv";

export { buildSshTunnelArgv } from "./ssh-tunnel-argv";

const SAFE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_TUNNELS = 16;
const STOP_GRACE_MS = 3_000;

interface RunningTunnel {
  child: ChildProcess;
  pid: number;
  error: string | null;
}

const activeTunnels = new Map<string, RunningTunnel>();
const isAlive = ({ child, error }: RunningTunnel): boolean =>
  child.exitCode === null && child.signalCode === null && !child.killed && !(error && !child.pid);

/** One mutation at a time: overlapping starts orphan the first ssh, overlapping
 *  saves drop a record. */
let mutations: Promise<unknown> = Promise.resolve();
function exclusive<T>(task: () => Promise<T>): Promise<T> {
  const next = mutations.then(task, task);
  mutations = next.catch(() => undefined);
  return next;
}

export function tunnelStorePath(): string {
  const custom = process.env.MSO_REMOTE_TUNNELS_FILE?.trim();
  if (custom) return path.resolve(custom);
  return path.join(os.homedir(), ".mso", "remote-tunnels.json");
}

function validPort(value: unknown, min: number, max: number): number {
  const num = Number(value);
  if (!Number.isInteger(num) || num < min || num > max) throw new Error(`Port must be between ${min} and ${max}`);
  return num;
}

async function readRecords(): Promise<SshTunnelRecord[]> {
  let raw: string;
  try {
    raw = await fs.readFile(tunnelStorePath(), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  // Fail loud: an unreadable store read as "empty" was overwritten by the next save.
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { parsed = null; }
  if (!Array.isArray(parsed)) throw new Error("The SSH tunnel store is damaged; repair or move remote-tunnels.json before changing tunnels");
  return parsed as SshTunnelRecord[];
}

async function writeRecords(records: SshTunnelRecord[]): Promise<void> {
  const file = tunnelStorePath();
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.tmp.${process.pid}.${Date.now()}`;
  await fs.writeFile(temp, `${JSON.stringify(records, null, 2)}\n`, { mode: 0o600 });
  await fs.rename(temp, file);
}

function toView(record: SshTunnelRecord): SshTunnelView {
  const running = activeTunnels.get(record.id);
  const alive = Boolean(running && isAlive(running));
  return {
    ...record,
    active: alive,
    pid: alive ? running!.pid : null,
    localUrl: `http://127.0.0.1:${record.localPort}`,
    error: running?.error ?? null,
  };
}

export async function listSshTunnels(): Promise<SshTunnelSnapshot> {
  const [records, sshAvailable] = await Promise.all([readRecords(), commandExists("ssh")]);
  return {
    schemaVersion: 1,
    sshAvailable,
    tunnels: records.map(toView),
  };
}

export interface SaveSshTunnelInput {
  id: string;
  appId: string;
  title: string;
  sshUser: string;
  sshHost: string;
  sshPort?: number;
  remotePort: number;
  localPort: number;
  identityFile?: string;
}

export const saveSshTunnel = (input: SaveSshTunnelInput): Promise<SshTunnelView> => exclusive(() => save(input));
export const startSshTunnel = (id: string): Promise<SshTunnelView> => exclusive(() => start(id));
export const stopSshTunnel = (id: string): Promise<SshTunnelView | null> => exclusive(() => stop(id));

async function save(input: SaveSshTunnelInput): Promise<SshTunnelView> {
  const id = input.id.trim().toLowerCase();
  const appId = input.appId.trim().toLowerCase();
  const title = input.title.trim();
  const sshUser = input.sshUser.trim();
  const sshHost = input.sshHost.trim();
  if (!SAFE_ID.test(id) || !SAFE_ID.test(appId)) throw new Error("Tunnel ID and App ID must use lowercase letters, numbers, and hyphens");
  if (!title || title.length > 120) throw new Error("Title is required");
  if (!SAFE_USER.test(sshUser) || !SAFE_HOST.test(sshHost)) throw new Error("Invalid SSH user or host");
  const sshPort = validPort(input.sshPort ?? 22, 1, 65535);
  const remotePort = validPort(input.remotePort, 1, 65535);
  const localPort = validPort(input.localPort, 1024, 65535);
  resolveSshKey(input.identityFile);

  const records = await readRecords();
  const existing = records.find((r) => r.id === id);
  if (!existing && records.length >= MAX_TUNNELS) throw new Error("Maximum number of SSH tunnels reached");
  if (records.some((r) => r.id !== id && r.localPort === localPort)) {
    throw new Error(`Local port ${localPort} is already assigned to another tunnel`);
  }
  const now = new Date().toISOString();
  const nextRecord: SshTunnelRecord = {
    id,
    appId,
    title,
    sshUser,
    sshHost,
    sshPort,
    remotePort,
    localPort,
    ...(input.identityFile?.trim() ? { identityFile: input.identityFile.trim() } : {}),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  const next = existing ? records.map((r) => (r.id === id ? nextRecord : r)) : [...records, nextRecord];
  await writeRecords(next);
  // The running ssh still forwards the OLD ports, so an edited one is stopped.
  if (existing && buildSshTunnelArgv(existing).join("\0") !== buildSshTunnelArgv(nextRecord).join("\0")) await terminate(id);
  return toView(nextRecord);
}

async function start(id: string): Promise<SshTunnelView> {
  if (!SAFE_ID.test(id)) throw new Error("Invalid tunnel ID");
  const records = await readRecords();
  const record = records.find((r) => r.id === id);
  if (!record) throw new Error("Tunnel not found");
  if (!(await commandExists("ssh"))) throw new Error("OpenSSH client is not available on this host");
  await terminate(id);

  const argv = buildSshTunnelArgv(record);
  const child = spawn("ssh", argv, {
    stdio: ["ignore", "ignore", "pipe"],
    env: childEnv() as NodeJS.ProcessEnv,
  });
  const entry: RunningTunnel = { child, pid: child.pid ?? 0, error: null };
  activeTunnels.set(id, entry);
  child.stderr?.on("data", (chunk: Buffer) => {
    const line = redact(chunk.toString("utf8").trim());
    if (line) entry.error = line.slice(0, 240);
  });
  // Unhandled, a failed spawn's 'error' event would take the whole cockpit down.
  child.once("error", (error) => { entry.error = redact(error.message).slice(0, 240); });
  child.once("exit", (code) => {
    if (code && code !== 0 && !entry.error) entry.error = `ssh exited with code ${code}`;
  });
  return toView(record);
}

/** Waits for the exit so a restart does not race the old process for its port. */
async function terminate(id: string): Promise<void> {
  const running = activeTunnels.get(id);
  if (!running) return;
  activeTunnels.delete(id);
  if (!isAlive(running) || !running.child.pid) return;
  await new Promise<void>((resolve) => {
    const force = setTimeout(() => { running.child.kill("SIGKILL"); resolve(); }, STOP_GRACE_MS);
    running.child.once("exit", () => { clearTimeout(force); resolve(); });
    running.child.kill("SIGTERM");
  });
}

async function stop(id: string): Promise<SshTunnelView | null> {
  await terminate(id);
  const records = await readRecords();
  const record = records.find((r) => r.id === id);
  return record ? toView(record) : null;
}

export const deleteSshTunnel = (id: string): Promise<void> => exclusive(async () => {
  await terminate(id);
  const records = await readRecords();
  await writeRecords(records.filter((r) => r.id !== id));
});
