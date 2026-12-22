// The fixed argv for a loopback-only `ssh -N -L` forward, and what may go into it.
import os from "node:os";
import path from "node:path";
import type { SshTunnelRecord } from "@/lib/contracts/remote-connect";

export const SAFE_USER = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
export const SAFE_HOST = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,252}$/;

export function resolveSshKey(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  if (trimmed.includes("\0") || /[\r\n]/.test(trimmed)) throw new Error("Invalid SSH key path");
  const sshDir = path.resolve(path.join(os.homedir(), ".ssh"));
  const expanded = trimmed.startsWith("~/") ? path.join(os.homedir(), trimmed.slice(2)) : path.resolve(sshDir, trimmed);
  const resolved = path.resolve(expanded);
  if (resolved !== sshDir && !resolved.startsWith(`${sshDir}${path.sep}`)) {
    throw new Error("SSH key file must live inside ~/.ssh");
  }
  return resolved;
}

export function buildSshTunnelArgv(record: SshTunnelRecord): string[] {
  if (!SAFE_USER.test(record.sshUser) || !SAFE_HOST.test(record.sshHost)) {
    throw new Error("Invalid SSH user or host");
  }
  const resolvedKey = resolveSshKey(record.identityFile);
  return [
    "-N",
    "-o", "BatchMode=yes",
    "-o", "ExitOnForwardFailure=yes",
    "-o", "ServerAliveInterval=30",
    "-o", "ServerAliveCountMax=3",
    "-o", "ConnectTimeout=10",
    "-o", "StrictHostKeyChecking=accept-new",
    "-L", `127.0.0.1:${record.localPort}:127.0.0.1:${record.remotePort}`,
    "-p", String(record.sshPort),
    ...(resolvedKey ? ["-i", resolvedKey] : []),
    "--",
    `${record.sshUser}@${record.sshHost}`,
  ];
}
