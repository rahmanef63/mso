import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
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
  const configStat = await fs.lstat(configPath).catch(() => null);
  if (configStat) {
    if (!configStat.isFile() || configStat.isSymbolicLink() || configStat.size > 64 * 1024)
      throw new IntegrationError("invalid_convex_project_config", 409);
    try {
      const config = JSON.parse(await fs.readFile(configPath, "utf8"));
      if (config.functions !== undefined) {
        if (typeof config.functions !== "string" || !config.functions.trim() || path.isAbsolute(config.functions))
          throw new Error("invalid functions");
        functions = config.functions;
      }
    } catch {
      throw new IntegrationError("invalid_convex_project_config", 409);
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
