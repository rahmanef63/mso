// Scoped, tamper-checked preview cache and revision index for Universal Preview.
import { createHash } from "node:crypto";
import { constants as fsConstants, promises as fs } from "node:fs";
import path from "node:path";
import { ArtCraftPathError, assertSafeFileName, assertSafeSegment, atomicWriteJson, isPathInside, scopeHash, scopedCacheDir, type ArtCraftDirs } from "./paths";
import type { ArtCraftRevisionRecord, UniversalPreviewPayload } from "./types";

const OPEN_READ_NOFOLLOW = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);

async function readRegularJsonNoFollow<T>(filePath: string): Promise<T | null> {
  let handle: fs.FileHandle | null = null;
  try {
    handle = await fs.open(filePath, OPEN_READ_NOFOLLOW);
    const stat = await handle.stat();
    if (!stat.isFile()) return null;
    return JSON.parse(await handle.readFile({ encoding: "utf8" })) as T;
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => {});
  }
}

export type PreviewScope = { tenantId: string; projectId: string };

function canonicalJson(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).filter((key) => obj[key] !== undefined && typeof obj[key] !== "function").sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(obj[key])}`).join(",")}}`;
}

export function computePreviewCacheKey(input: { tenantId: string; projectId: string; sourceSha256: string; revision: string; toolVersion: string; options?: Record<string, unknown> }): string {
  const canonical = canonicalJson({ tenantId: input.tenantId, projectId: input.projectId, sourceSha256: input.sourceSha256, revision: input.revision, toolVersion: input.toolVersion, options: input.options ?? {} });
  return createHash("sha256").update(canonical).digest("hex").slice(0, 32);
}

function cleanScope(scope: PreviewScope): PreviewScope {
  return { tenantId: assertSafeSegment(scope.tenantId, "tenantId"), projectId: assertSafeSegment(scope.projectId, "projectId") };
}

async function readPayloadFile(dirs: ArtCraftDirs, scope: PreviewScope, cacheKey: string): Promise<{ payload: UniversalPreviewPayload; dir: string } | null> {
  const clean = cleanScope(scope);
  const dir = scopedCacheDir(dirs, clean.tenantId, clean.projectId, cacheKey);
  const previewFile = path.join(dir, "preview.json");
  if (!isPathInside(previewFile, dir)) return null;
  const payload = await readRegularJsonNoFollow<UniversalPreviewPayload>(previewFile);
  if (!payload || typeof payload !== "object") return null;
  if (payload.cacheKey !== cacheKey) return null;
  if (payload.tenantId !== clean.tenantId || payload.projectId !== clean.projectId) return null;
  if (!Array.isArray(payload.artifacts)) return null;
  return { payload, dir };
}

async function artifactFileOk(dir: string, fileName: string): Promise<boolean> {
  let safe: string;
  try { safe = assertSafeFileName(fileName); } catch { return false; }
  const full = path.join(dir, safe);
  if (!isPathInside(full, dir)) return false;
  const lstat = await fs.lstat(full).catch(() => null);
  if (!lstat || lstat.isSymbolicLink() || !lstat.isFile()) return false;
  const realDir = await fs.realpath(dir).catch(() => null);
  const realFile = await fs.realpath(full).catch(() => null);
  return Boolean(realDir && realFile && isPathInside(realFile, realDir));
}

export async function readPreviewCache(dirs: ArtCraftDirs, scope: PreviewScope, cacheKey: string): Promise<UniversalPreviewPayload | null> {
  const found = await readPayloadFile(dirs, scope, cacheKey);
  if (!found) return null;
  for (const artifact of found.payload.artifacts) {
    if (!artifact || typeof artifact.fileName !== "string" || !(await artifactFileOk(found.dir, artifact.fileName))) return null;
  }
  return { ...found.payload, cached: true };
}

export async function writePreviewCache(dirs: ArtCraftDirs, payload: UniversalPreviewPayload, stagedArtifacts: Array<{ srcPath: string; fileName: string }> = []): Promise<UniversalPreviewPayload> {
  const scope = cleanScope({ tenantId: payload.tenantId, projectId: payload.projectId });
  const cacheKey = assertSafeSegment(payload.cacheKey, "cacheKey");
  const dir = scopedCacheDir(dirs, scope.tenantId, scope.projectId, cacheKey);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  for (const staged of stagedArtifacts) {
    const fileName = assertSafeFileName(staged.fileName);
    const dest = path.join(dir, fileName);
    if (!isPathInside(dest, dir)) throw new ArtCraftPathError("PATH_ESCAPE", "Artifact path escapes cache directory");
    const srcLstat = await fs.lstat(staged.srcPath).catch(() => null);
    if (!srcLstat) throw new ArtCraftPathError("NOT_FOUND", `Staged artifact missing: ${fileName}`);
    if (srcLstat.isSymbolicLink() || !srcLstat.isFile()) throw new ArtCraftPathError("SYMLINK_REJECTED", `Staged artifact must be a regular file: ${fileName}`);
    const existing = await fs.lstat(dest).catch(() => null);
    if (existing?.isSymbolicLink()) await fs.unlink(dest);
    else if (existing?.isDirectory()) throw new ArtCraftPathError("INVALID_TARGET", `Cache artifact target is a directory: ${fileName}`);
    await fs.copyFile(staged.srcPath, dest);
    await fs.chmod(dest, 0o600);
  }
  const previewPath = path.join(dir, "preview.json");
  if (!isPathInside(previewPath, dir)) throw new ArtCraftPathError("PATH_ESCAPE", "Preview manifest escaped cache directory");
  const stored: UniversalPreviewPayload = { ...payload, tenantId: scope.tenantId, projectId: scope.projectId, cacheKey };
  await atomicWriteJson(previewPath, stored);
  return stored;
}

export async function resolveAuthorizedArtifact(dirs: ArtCraftDirs, scope: PreviewScope, cacheKey: string, fileName: string): Promise<{ fullPath: string; mimeType: string; sizeBytes: number } | null> {
  const safeName = assertSafeFileName(fileName);
  const found = await readPayloadFile(dirs, scope, cacheKey);
  if (!found) return null;
  const declared = found.payload.artifacts.find((artifact) => artifact && artifact.fileName === safeName);
  if (!declared) return null;
  const fullPath = path.join(found.dir, safeName);
  if (!isPathInside(fullPath, found.dir) || !isPathInside(fullPath, dirs.cache)) throw new ArtCraftPathError("PATH_ESCAPE", "Artifact path escaped cache directory");
  const lstat = await fs.lstat(fullPath).catch(() => null);
  if (!lstat) return null;
  if (lstat.isSymbolicLink()) throw new ArtCraftPathError("SYMLINK_REJECTED", "Symlinked cached artifacts are rejected");
  if (!lstat.isFile()) return null;
  const realDir = await fs.realpath(found.dir);
  const realFile = await fs.realpath(fullPath);
  if (!isPathInside(realFile, realDir)) throw new ArtCraftPathError("PATH_ESCAPE", "Artifact resolved outside cache directory");
  return { fullPath, mimeType: typeof declared.mimeType === "string" ? declared.mimeType : "application/octet-stream", sizeBytes: lstat.size };
}

interface RevisionIndex {
  tenantId: string;
  projectId: string;
  revisions: ArtCraftRevisionRecord[];
}

function revisionsIndexFile(dirs: ArtCraftDirs, scope: PreviewScope): { file: string; clean: PreviewScope } {
  const clean = cleanScope(scope);
  const file = path.join(dirs.revisions, scopeHash(clean.tenantId), scopeHash(clean.projectId), "revisions.json");
  if (!isPathInside(file, dirs.revisions)) throw new ArtCraftPathError("PATH_ESCAPE", "Revision index escaped revisions root");
  return { file, clean };
}

async function readRevisionIndex(dirs: ArtCraftDirs, scope: PreviewScope): Promise<RevisionIndex | null> {
  const { file, clean } = revisionsIndexFile(dirs, scope);
  const parsed = await readRegularJsonNoFollow<RevisionIndex>(file);
  if (!parsed || parsed.tenantId !== clean.tenantId || parsed.projectId !== clean.projectId || !Array.isArray(parsed.revisions)) return null;
  return parsed;
}

export async function appendRevision(dirs: ArtCraftDirs, rev: ArtCraftRevisionRecord): Promise<void> {
  const { file, clean } = revisionsIndexFile(dirs, { tenantId: rev.tenantId, projectId: rev.projectId });
  const index = (await readRevisionIndex(dirs, clean)) ?? { tenantId: clean.tenantId, projectId: clean.projectId, revisions: [] };
  index.revisions.push({ ...rev, tenantId: clean.tenantId, projectId: clean.projectId });
  await atomicWriteJson(file, index);
}

export async function listRevisions(dirs: ArtCraftDirs, scope: PreviewScope, sourcePath?: string): Promise<ArtCraftRevisionRecord[]> {
  const clean = cleanScope(scope);
  const index = await readRevisionIndex(dirs, clean);
  if (!index) return [];
  const items = sourcePath ? index.revisions.filter((rev) => rev && rev.sourcePath === sourcePath) : index.revisions;
  return items.map((rev) => ({ ...rev }));
}
