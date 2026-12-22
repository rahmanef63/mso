import os from "node:os";

/**
 * Whether the process that owned a "running" receipt can no longer be working on it. Only call this
 * for a receipt written by another runtime instance. A bare `kill(pid, 0)` is not enough: process ids
 * are reused after a reboot and are often identical across container restarts, which would keep a
 * dead run "running" forever.
 */
export function runOwnerGone(pid: number, startedAt: string): boolean {
  if (pid === process.pid) return true;
  if (Date.parse(startedAt) < Date.now() - os.uptime() * 1000) return true;
  try { process.kill(pid, 0); return false; }
  catch (error) { return (error as NodeJS.ErrnoException).code === "ESRCH"; }
}
