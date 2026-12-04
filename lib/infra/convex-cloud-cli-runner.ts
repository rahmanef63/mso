import { spawn } from "node:child_process";
import { constants, promises as fs } from "node:fs";
import path from "node:path";
import { childEnv } from "@/lib/host/child-env";
import { resolveReadable } from "@/lib/host/paths";
import { IntegrationError } from "./identity";
import { stageConvexSnapshot } from "./convex-snapshot-stage";

export type ConvexCliResult = {
  code: number;
  stdout: string;
  stderr: string;
  durationMs: number;
};

export type RunConvexCli = (
  executable: string,
  args: string[],
  options: { cwd: string; env: Record<string, string>; timeoutMs: number },
) => Promise<ConvexCliResult>;

const MAX_CLI_OUTPUT = 64 * 1024;

function appendBounded(current: string, chunk: Buffer | string): string {
  const text = current + chunk.toString();
  return text.length <= MAX_CLI_OUTPUT
    ? text
    : text.slice(text.length - MAX_CLI_OUTPUT);
}

export function redactConvexCliText(text: string, deployKey: string): string {
  if (!text) return "";
  return text
    .split(deployKey)
    .join("[REDACTED_DEPLOY_KEY]")
    .replace(
      /(?:prod|dev|preview|project):[A-Za-z0-9:_-]+\|[A-Za-z0-9+/=_-]{16,}/g,
      "[REDACTED_DEPLOY_KEY]",
    )
    .slice(-8_000);
}

export const runConvexCli: RunConvexCli = async (
  executable,
  args,
  options,
) =>
  new Promise<ConvexCliResult>((resolve, reject) => {
    const started = Date.now();
    const child = spawn(executable, args, {
      cwd: options.cwd,
      env: options.env as NodeJS.ProcessEnv,
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
    });
    child.stdin.end();
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout = appendBounded(stdout, chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr = appendBounded(stderr, chunk);
    });
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 2_000).unref();
    }, options.timeoutMs);
    child.once("error", (error: Error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("close", (code: number | null) => {
      clearTimeout(timer);
      resolve({
        code: code ?? -1,
        stdout,
        stderr,
        durationMs: Date.now() - started,
      });
    });
  });

export async function convexProjectContext(projectPath: unknown) {
  if (typeof projectPath !== "string" || !projectPath.trim())
    throw new IntegrationError("invalid_project_path");
  const project = await resolveReadable(projectPath.trim()).catch(() => {
    throw new IntegrationError("invalid_project_path");
  });
  const stat = await fs.stat(project).catch(() => null);
  if (!stat?.isDirectory()) throw new IntegrationError("invalid_project_path");
  if (typeof process.getuid === "function" && stat.uid !== process.getuid())
    throw new IntegrationError("invalid_project_path");

  let functions = "convex";
  const configPath = path.join(project, "convex.json");
  // Open once, reject symlinks and special files, and validate/read the same
  // descriptor. A path-based lstat followed by readFile is vulnerable to swaps.
  let configHandle;
  try {
    configHandle = await fs.open(configPath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT")
      throw new IntegrationError("invalid_convex_project_config", 409);
  }
  if (configHandle) {
    try {
      const configStat = await configHandle.stat();
      const limit = 64 * 1024;
      if (!configStat.isFile() || configStat.size > limit ||
          (typeof process.getuid === "function" && configStat.uid !== process.getuid()))
        throw new Error("invalid config");
      const buffer = Buffer.alloc(limit + 1);
      let length = 0;
      while (length < buffer.length) {
        const { bytesRead } = await configHandle.read(buffer, length, buffer.length - length, length);
        if (!bytesRead) break;
        length += bytesRead;
      }
      if (length > limit) throw new Error("config too large");
      const config = JSON.parse(buffer.subarray(0, length).toString("utf8"));
      if (!config || typeof config !== "object" || Array.isArray(config))
        throw new Error("invalid config");
      if (config.functions !== undefined) {
        if (typeof config.functions !== "string" || !config.functions.trim() || path.isAbsolute(config.functions))
          throw new Error("invalid functions");
        functions = config.functions;
      }
    } catch {
      throw new IntegrationError("invalid_convex_project_config", 409);
    } finally {
      await configHandle.close();
    }
  }
  const convexDir = await fs.realpath(path.resolve(project, functions)).catch(() => null);
  const relative = convexDir && path.relative(project, convexDir);
  if (!convexDir || !relative || relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative) ||
      !(await fs.stat(convexDir).catch(() => null))?.isDirectory())
    throw new IntegrationError("convex_project_required", 409);

  const executable = path.join(project, "node_modules", ".bin", "convex");
  const cli = await fs.stat(executable).catch(() => null);
  if (!cli?.isFile())
    throw new IntegrationError("convex_cli_required", 409);

  return { project, executable };
}

export async function convexSnapshotContext(snapshotPath: unknown) {
  if (typeof snapshotPath !== "string" || !snapshotPath.trim())
    throw new IntegrationError("invalid_snapshot_path");
  const requestedPath = snapshotPath.trim();
  const snapshot = await resolveReadable(requestedPath).catch(() => {
    throw new IntegrationError("invalid_snapshot_path");
  });
  if (!snapshot.toLowerCase().endsWith(".zip"))
    throw new IntegrationError("convex_snapshot_zip_required");
  return { snapshot, ...(await stageConvexSnapshot(requestedPath, snapshot)) };
}

export function convexCliEnv(deployKey: string): Record<string, string> {
  const env = childEnv();
  delete env.CONVEX_DEPLOYMENT;
  delete env.CONVEX_SELF_HOSTED_URL;
  delete env.CONVEX_SELF_HOSTED_ADMIN_KEY;
  delete env.CONVEX_OVERRIDE_ACCESS_TOKEN;
  env.CONVEX_DEPLOY_KEY = deployKey;
  env.CI = "1";
  return env;
}

export function throwConvexCliFailure(
  operation: "deploy" | "import",
  result: ConvexCliResult,
  deployKey: string,
): never {
  const redacted = redactConvexCliText(
    [result.stderr, result.stdout].filter(Boolean).join("\n"),
    deployKey,
  );
  const error = new IntegrationError(
    operation === "deploy"
      ? "convex_cloud_deploy_failed"
      : "convex_cloud_import_failed",
    502,
  );
  Object.assign(error, {
    detail: redacted || `convex ${operation} exited ${result.code}`,
  });
  throw error;
}
