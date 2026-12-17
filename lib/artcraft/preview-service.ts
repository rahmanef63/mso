// Universal Preview orchestration: scoped cache lookup, pure-code preview, and bounded ArtCraft fallback.
import { promises as fs } from "node:fs";
import path from "node:path";
import { getArtCraftApp } from "./manifest";
import { ensureArtCraftDirs, getArtCraftDirs, normalizeScope, sha256File, validateInputFile } from "./paths";
import { computePreviewCacheKey, listRevisions, readPreviewCache, resolveAuthorizedArtifact, writePreviewCache } from "./preview-cache";
import { parseCsvPaginated, runPureCodeOperation } from "./pure-code";
import { routeArtCraftTask } from "./router";
import { executeArtCraftJob } from "./service";
import type { ArtCraftArtifactRef, UniversalPreviewPayload } from "./types";

const nowIso = (): string => new Date().toISOString();

function withArtifactUrls(
  artifacts: readonly ArtCraftArtifactRef[],
  scope: { tenantId: string; projectId: string },
  cacheKey: string,
): ArtCraftArtifactRef[] {
  return artifacts.map((a) => ({
    ...a,
    artifactUrl: `/api/v1/artcraft/preview/artifact?tenantId=${encodeURIComponent(scope.tenantId)}&projectId=${encodeURIComponent(scope.projectId)}&key=${encodeURIComponent(cacheKey)}&file=${encodeURIComponent(a.fileName)}`,
  }));
}

export async function getOrGenerateUniversalPreview(input: {
  path: string;
  tenantId?: string;
  projectId?: string;
  revision?: string;
  generate?: boolean;
  rootDir?: string;
  allowedRoots?: readonly string[];
}): Promise<UniversalPreviewPayload> {
  const dirs = await ensureArtCraftDirs(input.rootDir);
  const scope = normalizeScope(input.tenantId, input.projectId);
  const validated = await validateInputFile(input.path, input.allowedRoots ?? []);
  const sourceSha256 = await sha256File(validated.realPath);
  const sourceName = path.basename(validated.realPath);
  const revisions = await listRevisions(dirs, scope, validated.realPath);
  const revision = input.revision?.trim() || revisions.at(-1)?.revisionId || "source";
  const decision = routeArtCraftTask({ action: "preview", inputPath: validated.realPath });
  const app = decision.appId ? getArtCraftApp(decision.appId) : null;
  const toolVersion = decision.engine === "pure-code" ? "pure-code-2" : (app?.version ?? "unknown");
  const cacheKey = computePreviewCacheKey({
    tenantId: scope.tenantId,
    projectId: scope.projectId,
    sourceSha256,
    revision,
    toolVersion,
    options: decision.previewCaps,
  });
  const cached = await readPreviewCache(dirs, scope, cacheKey);
  if (cached) return { ...cached, cached: true, revisions };

  if (decision.engine === "pure-code" && decision.allowed) {
    const ext = path.extname(validated.realPath).toLowerCase();
    const raster = [".png", ".jpg", ".jpeg", ".webp"].includes(ext);
    const temp = raster ? await fs.mkdtemp(path.join(dirs.staging, "preview-")) : undefined;
    try {
      const res = await runPureCodeOperation({
        action: "preview", inputPath: validated.realPath,
        outputPath: temp ? path.join(temp, "preview.webp") : undefined,
      });
      const artifacts = withArtifactUrls(res.artifacts ?? [], scope, cacheKey);
      const payload: UniversalPreviewPayload = {
        cacheKey, cached: false, tenantId: scope.tenantId, projectId: scope.projectId,
        sourcePath: validated.realPath, sourceName, sourceSha256, sourceSizeBytes: validated.sizeBytes,
        kind: res.kind, engine: "pure-code", appId: null, toolVersion, status: "ready", reason: decision.reason,
        artifacts, table: res.table, textPreview: res.textPreview, sanitizedSvg: res.sanitizedSvg,
        revisions, createdAt: nowIso(),
      };
      const srcPath = res.kind === "audio" ? validated.realPath : res.outputPath;
      const staged = srcPath && artifacts[0] ? [{ srcPath, fileName: artifacts[0].fileName }] : [];
      return await writePreviewCache(dirs, payload, staged);
    } finally {
      if (temp) await fs.rm(temp, { recursive: true, force: true });
    }
  }

  if (!input.generate) {
    return {
      cacheKey, cached: false, tenantId: scope.tenantId, projectId: scope.projectId,
      sourcePath: validated.realPath, sourceName, sourceSha256, sourceSizeBytes: validated.sizeBytes,
      kind: "unavailable", engine: decision.engine, appId: decision.appId, toolVersion, status: "unavailable",
      reason: `${decision.reason} Click Generate preview to render safely on demand.`,
      artifacts: [], revisions, createdAt: nowIso(),
    };
  }

  const job = await executeArtCraftJob(
    { action: "preview", appId: decision.appId ?? undefined, inputPath: validated.realPath, tenantId: scope.tenantId, projectId: scope.projectId },
    { rootDir: input.rootDir, allowedRoots: input.allowedRoots },
  );
  if (job.status !== "completed") {
    return {
      cacheKey, cached: false, tenantId: scope.tenantId, projectId: scope.projectId,
      sourcePath: validated.realPath, sourceName, sourceSha256, sourceSizeBytes: validated.sizeBytes,
      kind: "unavailable", engine: "artcraft", appId: decision.appId, toolVersion, status: "error", jobId: job.id,
      reason: decision.reason, error: job.errorMessage ?? job.errorCode ?? "Preview generation failed",
      artifacts: [], revisions, createdAt: nowIso(),
    };
  }

  const stagingDir = path.join(dirs.staging, job.id);
  const { default: sharp } = await import("sharp");
  const staged: Array<{ srcPath: string; fileName: string }> = [];
  const rawArtifacts = job.artifacts ?? [];
  const cappedArtifacts: ArtCraftArtifactRef[] = [];
  for (const a of rawArtifacts) {
    const srcPath = path.join(stagingDir, a.kind === "slides" ? "slides" : "", a.fileName);
    if (/\.(png|jpe?g|webp)$/i.test(a.fileName)) {
      const meta = await sharp(srcPath).metadata().catch(() => null);
      if (meta?.width && meta.height && Math.max(meta.width, meta.height) > decision.previewCaps.imageMaxPx) {
        const cappedPath = `${srcPath}.capped.png`;
        const info = await sharp(srcPath).resize(decision.previewCaps.imageMaxPx, decision.previewCaps.imageMaxPx, { fit: "inside", withoutEnlargement: true }).png().toFile(cappedPath);
        await fs.rename(cappedPath, srcPath);
        cappedArtifacts.push({ ...a, width: info.width, height: info.height, sizeBytes: info.size, sha256: await sha256File(srcPath) });
      } else {
        cappedArtifacts.push({ ...a, width: meta?.width, height: meta?.height });
      }
    } else cappedArtifacts.push(a);
    staged.push({ srcPath, fileName: a.fileName });
  }
  const artifacts = withArtifactUrls(cappedArtifacts, scope, cacheKey);
  let table: UniversalPreviewPayload["table"];
  const csvArt = staged.find((s) => s.fileName.endsWith(".csv"));
  if (csvArt) {
    const csvText = await fs.readFile(csvArt.srcPath, "utf8").catch(() => "");
    if (csvText) table = parseCsvPaginated(csvText, { page: 1, pageSize: 50 });
  }
  const payload: UniversalPreviewPayload = {
    cacheKey, cached: false, tenantId: scope.tenantId, projectId: scope.projectId,
    sourcePath: validated.realPath, sourceName, sourceSha256, sourceSizeBytes: validated.sizeBytes,
    kind: artifacts[0]?.kind ?? (table ? "table" : "text"), engine: "artcraft", appId: decision.appId, toolVersion,
    status: "ready", jobId: job.id, progress: 100, reason: decision.reason, artifacts, table,
    revisions: await listRevisions(dirs, scope, validated.realPath), createdAt: nowIso(),
  };
  return writePreviewCache(dirs, payload, staged);
}

export const resolveArtCraftPreviewArtifact = (
  scope: { tenantId: string; projectId: string },
  cacheKey: string,
  fileName: string,
  rootDir?: string,
) => resolveAuthorizedArtifact(getArtCraftDirs(rootDir), scope, cacheKey, fileName);
