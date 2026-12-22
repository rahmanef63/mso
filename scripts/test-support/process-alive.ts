import fs from "node:fs";

/**
 * True while the process can still run code. A killed orphan stays visible to `kill(pid, 0)` as a
 * zombie until PID 1 reaps it, which a container init may do late or never, so a bare signal-0
 * probe makes "was it stopped?" depend on the machine.
 */
export function processRuns(pid: number): boolean {
  try { process.kill(pid, 0); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EPERM") return false;
  }
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    return !/^[ZX]/.test(stat.slice(stat.lastIndexOf(") ") + 2));
  } catch { return !fs.existsSync("/proc/self/stat"); }
}
