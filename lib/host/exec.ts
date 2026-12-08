// SERVER-ONLY. One-shot shell runner behind /api/v1/exec/run. Non-interactive:
// captured stdout/stderr + exit code, bounded time + output. cwd is constrained
// to the WRITE roots (explicit invalid paths fail closed). The command itself is the
// session-authenticated owner's responsibility (this is a VPS-control OS — RCE
// for the owner is the point; the gate is the signed-cookie + approved device).
import { spawn, type ChildProcess } from "child_process";
import path from "path";
import { promises as fs } from "fs";
import type { ExecResult } from "@/lib/contracts/os-api";
import { HostError } from "./host-error";
import { homeDir, isUnderRoot, resolveWriteRoots } from "./paths";
import { childEnv } from "./child-env";
import { matchDestructive } from "./destructive-patterns";
import { isolatedCwd } from "./fs-isolation";

const TIMEOUT_MS = 30_000;
const KILL_GRACE_MS = 150;
const MAX_OUTPUT = 1_000_000; // 1 MiB per stream

// Live exec runs on whatever host serves MSO: bash on the Linux VPS (or
// macOS), the platform shell on Windows (local dev). Hardcoding /bin/bash broke
// EVERY command when the cockpit ran on a non-Linux host — so the shell tracks
// the actual server connection (vps vs local).
const SHELL = process.platform === "win32" ? process.env.ComSpec || "cmd.exe" : "/bin/bash";

// Returns the reason a command is refused, or null when it may run. The
// catastrophic-command patterns live in the isomorphic `destructive-patterns`
// module (shared with the assistant's approval card so it can flag a doomed
// command before the human approves it); the env override stays server-side.
export function destructiveReason(cmd: string): string | null {
  if (process.env.OS_EXEC_ALLOW_DESTRUCTIVE === "1") return null;
  return matchDestructive(cmd);
}

// Shared by one-shot commands, async jobs and PTYs. Only omitted cwd defaults.
export async function resolveCwd(requested?: string): Promise<string> {
  const home = homeDir();
  if (requested === undefined) return isolatedCwd(home);
  if (typeof requested !== "string" || !requested.trim()) throw new HostError("Working directory must not be empty");
  const absolute = requested === "~" ? home : requested.startsWith("~/")
    ? path.join(home, requested.slice(2))
    : path.resolve(requested);
  let real: string;
  try {
    real = await fs.realpath(absolute);
    if (!(await fs.stat(real)).isDirectory()) throw new Error("not a directory");
  } catch {
    throw new HostError("Working directory does not exist or is not a directory");
  }
  const roots = await resolveWriteRoots();
  if (!roots.some((r) => isUnderRoot(real, r))) throw new HostError("Working directory is outside writable roots");
  return isolatedCwd(real);
}

function killProcessGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  const pid = child.pid;
  if (!pid) return;
  if (process.platform !== "win32") {
    try {
      process.kill(-pid, signal);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ESRCH") return;
    }
  }
  try {
    child.kill(signal);
  } catch {
    /* process already exited */
  }
}

export interface RunCommandOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
}

export async function runCommand(
  cmd: string,
  cwd?: string,
  artifactEnv: Record<string, string> = {},
  options: RunCommandOptions = {},
): Promise<ExecResult> {
  if (typeof cmd !== "string" || !cmd.trim()) throw new HostError("Empty command");
  const blocked = destructiveReason(cmd);
  if (blocked) {
    return {
      stdout: "",
      stderr: `refused: ${blocked}. Run it over SSH if you really mean it (or set OS_EXEC_ALLOW_DESTRUCTIVE=1).`,
      code: 126,
    };
  }
  const dir = await resolveCwd(cwd);
  if (options.signal?.aborted) {
    return { stdout: "", stderr: "\n[aborted]", code: 1, cwd: dir };
  }
  const timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
  const detached = process.platform !== "win32";
  const shellArgs = process.platform === "win32" ? ["/d", "/s", "/c", cmd] : ["-c", cmd];
  return new Promise<ExecResult>((resolve) => {
    // childEnv preserves NODE_ENV (only the app's secrets are stripped), so the
    // ProcessEnv cast is sound — the typed shape just demands NODE_ENV present.
    const child = spawn(SHELL, shellArgs, {
      cwd: dir,
      env: { ...childEnv(), ...artifactEnv } as NodeJS.ProcessEnv,
      stdio: ["ignore", "pipe", "pipe"],
      detached,
      windowsHide: true,
    });
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let settled = false;
    let reason: "timeout" | "abort" | "overflow" | null = null;
    let killTimer: NodeJS.Timeout | undefined;
    let reapTimer: NodeJS.Timeout | undefined;

    const finish = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(killTimer);
      clearTimeout(reapTimer);
      options.signal?.removeEventListener("abort", onAbort);
      // Ensure no trapped grandchildren survive in the detached group after termination.
      if (reason) killProcessGroup(child, "SIGKILL");
      const stdout = Buffer.concat(stdoutChunks).toString("utf8");
      const rawStderr = Buffer.concat(stderrChunks).toString("utf8");
      const suffix =
        reason === "timeout"
          ? `\n[timed out after ${Math.round(timeoutMs / 1000)}s]`
          : reason === "abort"
            ? "\n[aborted]"
            : reason === "overflow"
              ? "\n[output limit exceeded]"
              : "";
      const exitCode = reason ? (code && code !== 0 ? code : 1) : (typeof code === "number" ? code : 1);
      resolve({ stdout, stderr: rawStderr + suffix, code: exitCode, cwd: dir });
    };

    const terminate = (why: "timeout" | "abort" | "overflow") => {
      if (reason) return;
      reason = why;
      killProcessGroup(child, "SIGTERM");
      killTimer = setTimeout(() => {
        killProcessGroup(child, "SIGKILL");
        child.stdout?.destroy();
        child.stderr?.destroy();
        finish(1);
      }, KILL_GRACE_MS);
      killTimer.unref?.();
    };

    const onAbort = () => terminate("abort");
    if (options.signal?.aborted) {
      terminate("abort");
    } else {
      options.signal?.addEventListener("abort", onAbort, { once: true });
    }

    const timer = setTimeout(() => terminate("timeout"), timeoutMs);
    timer.unref?.();

    const collect = (chunks: Buffer[], chunk: Buffer, isStderr: boolean) => {
      const next = (isStderr ? stderrBytes : stdoutBytes) + chunk.byteLength;
      if (next > MAX_OUTPUT) {
        terminate("overflow");
        return;
      }
      if (isStderr) stderrBytes = next;
      else stdoutBytes = next;
      chunks.push(chunk);
    };

    child.stdout?.on("data", (chunk: Buffer) => collect(stdoutChunks, chunk, false));
    child.stderr?.on("data", (chunk: Buffer) => collect(stderrChunks, chunk, true));

    child.once("error", () => {
      clearTimeout(killTimer);
      finish(1);
    });
    child.once("exit", (code) => {
      // Bound waiting on pipes in case a background process kept stdout/stderr open.
      reapTimer = setTimeout(() => {
        child.stdout?.destroy();
        child.stderr?.destroy();
        finish(code);
      }, KILL_GRACE_MS);
      reapTimer.unref?.();
    });
    child.once("close", (code) => {
      clearTimeout(killTimer);
      finish(code);
    });
  });
}
