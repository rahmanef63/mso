// High-level MSO x ArtCraft service uniting catalog, installer, router, pure-code, and queue.
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { buildArtCraftCommand, mimeTypeForFile } from "./adapters";
import { installAllArtCraft, installArtCraftApp, readInstallState, resolveVerifiedBinary, verifyArtCraftInstall } from "./installer";
import { ARTCRAFT_MANIFEST_VERSION, getArtCraftApp, listArtCraftApps, platformSupportFor, searchArtCraftApps } from "./manifest";
import { measureMemoryBudget } from "./memory-budget";
import { ensureArtCraftDirs, getArtCraftDirs, isPathInside, normalizeScope, sha256File, validateInputFile } from "./paths";
import { appendRevision } from "./preview-cache";
import { runPureCodeOperation } from "./pure-code";
import { createArtCraftQueue } from "./queue";
import { routeArtCraftTask } from "./router";
import type { ArtCraftArtifactRef, ArtCraftJobRecord, ArtCraftJobRequest, ArtCraftPriority, ArtCraftRevisionRecord, PreviewRenderKind } from "./types";

const defaultQueue = createArtCraftQueue();
const nowIso = (): string => new Date().toISOString();

async function collectStagedOutputs(
  expected: string | undefined,
  dirMode: boolean | undefined,
  kind: PreviewRenderKind,
): Promise<{ refs: ArtCraftArtifactRef[]; staged: Array<{ srcPath: string; fileName: string }> }> {
  if (!expected) return { refs: [], staged: [] };
  const st = await fs.lstat(expected).catch(() => null);
  if (!st || st.isSymbolicLink()) return { refs: [], staged: [] };
  const files: string[] = [];
  if (dirMode && st.isDirectory()) {
    const walk = async (dir: string, depth: number) => {
      if (depth > 2) return;
      for (const name of (await fs.readdir(dir)).sort()) {
        const full = path.join(dir, name);
        const cst = await fs.lstat(full).catch(() => null);
        if (!cst || cst.isSymbolicLink()) continue;
        if (cst.isFile()) files.push(full);
        else if (cst.isDirectory()) await walk(full, depth + 1);
      }
    };
    await walk(expected, 0);
  } else if (st.isFile()) files.push(expected);
  const refs: ArtCraftArtifactRef[] = [];
  const staged: Array<{ srcPath: string; fileName: string }> = [];
  for (const full of files) {
    const fst = await fs.stat(full);
    const fileName = path.basename(full);
    refs.push({ fileName, mimeType: mimeTypeForFile(full), sizeBytes: fst.size, sha256: await sha256File(full), kind });
    staged.push({ srcPath: full, fileName });
  }
  return { refs, staged };
}

export async function listArtCraftCatalog(opts: { query?: string; priority?: ArtCraftPriority; format?: string; category?: string; rootDir?: string } = {}) {
  const state = await readInstallState(opts.rootDir);
  const memory = await measureMemoryBudget();
  const apps = searchArtCraftApps(opts).map((entry) => {
    const rec = state.apps[entry.id];
    return {
      ...entry,
      platform: platformSupportFor(entry),
      install: rec ?? { appId: entry.id, version: entry.version, stage: "registered" as const, archiveSha256: entry.archiveSha256, licenseFiles: [], assetFiles: [] },
    };
  });
  return { manifestVersion: ARTCRAFT_MANIFEST_VERSION, storageRoot: getArtCraftDirs(opts.rootDir).root, totalApps: listArtCraftApps().length, apps, memory };
}

export async function inspectArtCraftCapabilities(input: { action: string; inputPath?: string; format?: string; appId?: string; preferEngine?: "pure-code" | "artcraft"; fidelity?: "standard" | "high"; rootDir?: string }) {
  const memory = await measureMemoryBudget();
  const decision = routeArtCraftTask({ ...input, memoryAdmissible: memory.admissible, memoryBlockReason: memory.blockReason });
  const app = decision.appId ? getArtCraftApp(decision.appId) ?? null : null;
  const install = decision.appId ? (await readInstallState(input.rootDir)).apps[decision.appId] ?? null : null;
  return { decision, app, install, memory };
}

export async function installArtCraft(opts: { appId?: string; all?: boolean; verifyOnly?: boolean; rootDir?: string } = {}) {
  if (opts.verifyOnly && opts.appId) return { records: [await verifyArtCraftInstall(opts.appId, { rootDir: opts.rootDir, runVersionProbe: true })] };
  if (opts.appId) {
    const r = await installArtCraftApp(opts.appId, { rootDir: opts.rootDir });
    const v = r.stage === "runnable" ? await verifyArtCraftInstall(opts.appId, { rootDir: opts.rootDir, runVersionProbe: true }) : r;
    return { records: [v] };
  }
  return installAllArtCraft({ rootDir: opts.rootDir });
}

export async function executeArtCraftJob(req: ArtCraftJobRequest, opts: { rootDir?: string; allowedRoots?: readonly string[] } = {}): Promise<ArtCraftJobRecord> {
  const dirs = await ensureArtCraftDirs(opts.rootDir);
  const scope = normalizeScope(req.tenantId, req.projectId);
  const allowedRoots = opts.allowedRoots ?? [];
  const validatedInput = req.inputPath ? await validateInputFile(req.inputPath, allowedRoots) : null;
  const memory = await measureMemoryBudget();
  const decision = routeArtCraftTask({
    action: req.action, inputPath: validatedInput?.realPath ?? req.inputPath, appId: req.appId,
    preferEngine: req.preferEngine, fidelity: req.fidelity,
    memoryAdmissible: req.allowUnguardedMemory ? true : memory.admissible, memoryBlockReason: memory.blockReason,
  });
  const id = `ac_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const actor = req.actor?.trim() || "operator";
  if (!decision.allowed) {
    return {
      id, idempotencyKey: req.idempotencyKey, status: "blocked", engine: decision.engine, appId: decision.appId,
      toolVersion: "blocked", action: req.action, tenantId: scope.tenantId, projectId: scope.projectId, actor,
      inputPath: validatedInput?.realPath, progress: 0, progressMessage: "Blocked", reason: decision.reason,
      createdAt: nowIso(), finishedAt: nowIso(), errorCode: "POLICY_BLOCKED", errorMessage: decision.blockReason ?? decision.reason,
    };
  }
  if (decision.engine === "pure-code") {
    const out = await runPureCodeOperation({ action: req.action, inputPath: validatedInput?.realPath, outputPath: req.outputPath, params: req.params });
    let revisionId: string | undefined;
    if (validatedInput && out.outputPath && (await fs.stat(out.outputPath).catch(() => null))) {
      revisionId = `rev_${randomUUID().slice(0, 12)}`;
      const rev: ArtCraftRevisionRecord = {
        revisionId, createdAt: nowIso(), tenantId: scope.tenantId, projectId: scope.projectId,
        sourcePath: validatedInput.realPath, sourceSha256: await sha256File(validatedInput.realPath),
        outputPath: out.outputPath, outputSha256: await sha256File(out.outputPath),
        engine: "pure-code", appId: null, toolVersion: "pure-code-1", action: req.action, jobId: id,
        sizeBytes: (await fs.stat(out.outputPath)).size, summary: out.summary,
      };
      await appendRevision(dirs, rev);
    }
    return {
      id, idempotencyKey: req.idempotencyKey, status: "completed", engine: "pure-code", appId: null,
      toolVersion: "pure-code-1", action: req.action, tenantId: scope.tenantId, projectId: scope.projectId, actor,
      inputPath: validatedInput?.realPath, outputPath: out.outputPath, revisionId, progress: 100, progressMessage: "Completed (pure-code)",
      reason: decision.reason, createdAt: nowIso(), startedAt: nowIso(), finishedAt: nowIso(), exitCode: 0,
      artifacts: out.artifacts, result: { summary: out.summary, kind: out.kind, ...(out.table ? { table: out.table } : {}), ...(out.data ?? {}) },
    };
  }
  const appId = decision.appId!;
  const bin = await resolveVerifiedBinary(appId, opts.rootDir);
  if (!bin.ok) {
    return {
      id, idempotencyKey: req.idempotencyKey, status: "failed", engine: "artcraft", appId, toolVersion: "unavailable",
      action: req.action, tenantId: scope.tenantId, projectId: scope.projectId, actor, inputPath: validatedInput?.realPath,
      progress: 0, progressMessage: `Failed: ${bin.code}`, reason: decision.reason, createdAt: nowIso(), finishedAt: nowIso(),
      errorCode: bin.code, errorMessage: bin.reason,
    };
  }
  const stagingDir = path.join(dirs.staging, id);
  await fs.mkdir(stagingDir, { recursive: true, mode: 0o700 });
  const cmd = await buildArtCraftCommand({ appId, action: req.action, inputPath: validatedInput?.realPath, stagingDir, params: req.params ?? {} });
  const queue = opts.rootDir ? createArtCraftQueue({ rootDir: opts.rootDir }) : defaultQueue;
  const baseJob: ArtCraftJobRecord = {
    id, idempotencyKey: req.idempotencyKey, status: "queued", engine: "artcraft", appId, toolVersion: bin.version,
    action: req.action, tenantId: scope.tenantId, projectId: scope.projectId, actor, inputPath: validatedInput?.realPath,
    outputPath: req.outputPath, progress: 0, progressMessage: "Queued", reason: decision.reason, createdAt: nowIso(),
  };
  return queue.enqueueAndRun({
    job: baseJob, binaryPath: bin.binaryPath, argv: cmd.argv, timeoutMs: req.timeoutMs, allowUnguardedMemory: req.allowUnguardedMemory,
    onBeforePublish: async () => {
      const { refs, staged } = await collectStagedOutputs(cmd.expectedOutputFile, cmd.outputDirMode, cmd.outputKind);
      let finalOut = req.outputPath;
      if (finalOut && staged[0]) {
        const resolvedOut = path.resolve(finalOut);
        if (allowedRoots.length > 0 && !allowedRoots.some((r) => isPathInside(resolvedOut, r))) throw new Error("Output path outside authorized roots");
        await fs.mkdir(path.dirname(resolvedOut), { recursive: true });
        const tmp = `${resolvedOut}.tmp.${id}`;
        await fs.copyFile(staged[0].srcPath, tmp);
        await fs.rename(tmp, resolvedOut);
        finalOut = resolvedOut;
      }
      let revisionId: string | undefined;
      const isMutationAction = req.action !== "preview" && req.action !== "inspect";
      if (isMutationAction && validatedInput && (finalOut || staged[0])) {
        const published = finalOut ?? staged[0]!.srcPath;
        revisionId = `rev_${randomUUID().slice(0, 12)}`;
        await appendRevision(dirs, {
          revisionId, createdAt: nowIso(), tenantId: scope.tenantId, projectId: scope.projectId,
          sourcePath: validatedInput.realPath, sourceSha256: await sha256File(validatedInput.realPath),
          outputPath: published, outputSha256: await sha256File(published), engine: "artcraft", appId,
          toolVersion: bin.version, action: req.action, jobId: id, sizeBytes: (await fs.stat(published)).size, summary: cmd.summary,
        });
      }
      return { artifacts: refs, outputPath: finalOut, result: { summary: cmd.summary, outputKind: cmd.outputKind, revisionId } };
    },
  });
}

export const getArtCraftJob = (id: string, rootDir?: string) => (rootDir ? createArtCraftQueue({ rootDir }) : defaultQueue).getJob(id);
export const listArtCraftJobs = (scope?: { tenantId?: string; projectId?: string }, rootDir?: string) => (rootDir ? createArtCraftQueue({ rootDir }) : defaultQueue).listJobs(scope);
export const cancelArtCraftJob = (id: string, rootDir?: string) => (rootDir ? createArtCraftQueue({ rootDir }) : defaultQueue).cancelJob(id);
