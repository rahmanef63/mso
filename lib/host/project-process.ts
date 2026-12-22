import type { ChildProcess } from "node:child_process";

/** Spawn options that give a project-owned child its own process group. */
export const PROJECT_CHILD_GROUP = { shell: false, detached: process.platform !== "win32", stdio: ["pipe", "pipe", "pipe"] as ("pipe")[] };

/** Signal the child and everything it started; `npx server` is at least two processes. */
export function killProjectChild(child: ChildProcess, signal: NodeJS.Signals): void {
  if (!child.pid) return;
  if (process.platform !== "win32") {
    try { process.kill(-child.pid, signal); return; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ESRCH") return; }
  }
  child.kill(signal);
}

/** A child may exit before it reads its input. That EPIPE is an `error` event on stdin,
 * and an unhandled one takes the whole server process down; the exit status already
 * reports the failure to the caller. */
export function ignoreClosedStdin(child: ChildProcess): void {
  child.stdin?.on("error", () => undefined);
}
