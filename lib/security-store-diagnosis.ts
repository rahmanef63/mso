import { promises as fs, constants as fsConstants } from "node:fs";
import type { StoreBusyReason } from "./security-store-busy";

export function pidIsGone(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
}

/** Why acquisition gave up. Diagnosis only: it never changes or removes a lock. */
export async function busyReason(lockPath: string, recoveryPath: string, staleMs: number): Promise<StoreBusyReason> {
  const guard = await lockOwner(recoveryPath);
  // A guard is held for one publish step. A dead owner, or an old guard that never got
  // its owner record, was left by a crash and is deliberately never broken automatically.
  if (guard && (guard.pid === null ? guard.ageMs > staleMs : pidIsGone(guard.pid))) return "abandoned_guard";
  return (await lockOwner(lockPath))?.pid ? "active_owner" : "contended";
}

async function lockOwner(file: string): Promise<{ pid: number | null; ageMs: number } | null> {
  let handle;
  try {
    handle = await fs.open(file, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK);
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 256) return null;
    const pid = Number((await handle.readFile("utf8")).split(":", 1)[0]);
    return { pid: Number.isInteger(pid) && pid > 1 ? pid : null, ageMs: Date.now() - stat.mtimeMs };
  } catch { return null; }
  finally { await handle?.close().catch(() => undefined); }
}
