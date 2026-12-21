// SERVER-ONLY. Whether any member of a process group can still run code.
import { promises as fs } from "node:fs";

/**
 * `kill(-pgid, 0)` also succeeds for zombies. A killed worker's orphans stay zombies until PID 1
 * reaps them, which a container init may do late or never, so the state in /proc decides.
 * Without a readable /proc the signal probe is the answer.
 */
export async function processGroupRuns(pgid: number): Promise<boolean> {
  if (!Number.isInteger(pgid) || pgid <= 0) return false;
  try { process.kill(-pgid, 0); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EPERM") return false;
  }
  let entries: string[];
  try { entries = await fs.readdir("/proc"); } catch { return true; }
  if (!entries.includes("self")) return true;
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    const stat = await fs.readFile(`/proc/${entry}/stat`, "utf8").catch(() => "");
    // "pid (comm) state ppid pgrp ...": comm may itself contain spaces and parentheses.
    const [state, , group] = stat.slice(stat.lastIndexOf(") ") + 2).split(" ");
    if (Number(group) === pgid && !/^[ZX]/.test(state ?? "")) return true;
  }
  return false;
}
