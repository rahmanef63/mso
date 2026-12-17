// Path, storage layout, and strict filesystem safety guards for ArtCraft runtime.
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { isCredentialPath } from "@/lib/host/paths";

export const MAX_ARTCRAFT_INPUT_BYTES = 256 * 1024 * 1024;
export const MAX_ARTCRAFT_OUTPUT_BYTES = 256 * 1024 * 1024;
const SAFE_SEGMENT = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

export class ArtCraftPathError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "ArtCraftPathError";
    this.code = code;
  }
}

export interface ArtCraftDirs {
  root: string;
  downloads: string;
  apps: string;
  state: string;
  queue: string;
  cache: string;
  staging: string;
  revisions: string;
  installStateFile: string;
  jobsStateFile: string;
  lockFile: string;
}

export function resolveArtCraftRoot(override?: string): string {
  const raw = (override ?? process.env.MSO_ARTCRAFT_DIR ?? "").trim();
  if (raw) {
    const resolved = path.resolve(raw);
    if (!path.isAbsolute(resolved)) throw new ArtCraftPathError("INVALID_ROOT", "MSO_ARTCRAFT_DIR must be absolute");
    return resolved;
  }
  return path.resolve(process.cwd(), ".mso", "artcraft");
}

export function getArtCraftDirs(overrideRoot?: string): ArtCraftDirs {
  const root = resolveArtCraftRoot(overrideRoot);
  const state = path.join(root, "state");
  const queue = path.join(root, "queue");
  return {
    root,
    downloads: path.join(root, "downloads"),
    apps: path.join(root, "apps"),
    state,
    queue,
    cache: path.join(root, "cache"),
    staging: path.join(root, "staging"),
    revisions: path.join(root, "revisions"),
    installStateFile: path.join(state, "install-state.json"),
    jobsStateFile: path.join(state, "jobs.json"),
    lockFile: path.join(queue, "active.lock"),
  };
}

export async function ensureArtCraftDirs(overrideRoot?: string): Promise<ArtCraftDirs> {
  const dirs = getArtCraftDirs(overrideRoot);
  for (const dir of [dirs.root, dirs.downloads, dirs.apps, dirs.state, dirs.queue, dirs.cache, dirs.staging, dirs.revisions]) {
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  }
  return dirs;
}

export function isPathInside(candidate: string, parent: string): boolean {
  const resolvedParent = path.resolve(parent);
  const resolvedCandidate = path.resolve(candidate);
  const rel = path.relative(resolvedParent, resolvedCandidate);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export function assertSafeSegment(value: string, label: string): string {
  const clean = value.trim();
  if (!SAFE_SEGMENT.test(clean) || clean === "." || clean === "..") {
    throw new ArtCraftPathError("INVALID_NAME", `Invalid ${label}: "${value}"`);
  }
  return clean;
}

export function assertSafeFileName(fileName: string): string {
  const clean = fileName.trim();
  if (!clean || clean.includes("/") || clean.includes("\\") || clean.includes("\0") || clean === "." || clean === "..") {
    throw new ArtCraftPathError("INVALID_FILENAME", `Unsafe file name: "${fileName}"`);
  }
  return clean;
}

export function scopeHash(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 24);
}

export function normalizeScope(tenantId?: string, projectId?: string): { tenantId: string; projectId: string } {
  const tenant = (tenantId?.trim() || "default-tenant");
  const project = (projectId?.trim() || "default-project");
  assertSafeSegment(tenant, "tenantId");
  assertSafeSegment(project, "projectId");
  return { tenantId: tenant, projectId: project };
}

export function scopedCacheDir(dirs: ArtCraftDirs, tenantId: string, projectId: string, cacheKey: string): string {
  const safeKey = assertSafeSegment(cacheKey, "cacheKey");
  const target = path.join(dirs.cache, scopeHash(tenantId), scopeHash(projectId), safeKey);
  if (!isPathInside(target, dirs.cache)) throw new ArtCraftPathError("PATH_ESCAPE", "Cache directory escaped root");
  return target;
}

export async function validateInputFile(
  rawPath: string,
  allowedRoots: readonly string[],
  maxBytes = MAX_ARTCRAFT_INPUT_BYTES,
): Promise<{ realPath: string; sizeBytes: number; mtimeMs: number }> {
  if (!rawPath || rawPath.includes("\0")) throw new ArtCraftPathError("INVALID_PATH", "Input path is required");
  const normalized = path.resolve(rawPath);
  if (isCredentialPath(normalized)) throw new ArtCraftPathError("CREDENTIAL_BLOCKED", "Credential/sensitive path blocked");
  const lstat = await fs.lstat(normalized).catch(() => null);
  if (!lstat) throw new ArtCraftPathError("NOT_FOUND", `Input file not found: ${rawPath}`);
  if (lstat.isSymbolicLink()) throw new ArtCraftPathError("SYMLINK_REJECTED", "Direct symlink inputs are rejected");
  if (!lstat.isFile()) throw new ArtCraftPathError("NOT_A_FILE", "Input path must be a regular file");
  const realPath = await fs.realpath(normalized);
  if (isCredentialPath(realPath)) throw new ArtCraftPathError("CREDENTIAL_BLOCKED", "Credential/sensitive path blocked");
  if (allowedRoots.length > 0) {
    const resolvedRoots = await Promise.all(allowedRoots.map((r) => fs.realpath(r).catch(() => path.resolve(r))));
    if (!resolvedRoots.some((root) => isPathInside(realPath, root))) {
      throw new ArtCraftPathError("OUTSIDE_ROOTS", "Input path is outside authorized project/workspace roots");
    }
  }
  if (lstat.size > maxBytes) {
    throw new ArtCraftPathError("FILE_TOO_LARGE", `Input size ${lstat.size} exceeds max ${maxBytes} bytes`);
  }
  await fs.access(realPath, fs.constants.R_OK);
  return { realPath, sizeBytes: lstat.size, mtimeMs: lstat.mtimeMs };
}

// Resolve the closest existing parent before creating directories. Reject symlinks
// and hard-linked targets so in-process writers cannot modify the source indirectly.
export async function validateOutputPath(raw: string, roots: readonly string[], source?: string): Promise<string> {
  const output = path.resolve(raw);
  const resolvedRoots = await Promise.all(roots.map((root) => fs.realpath(root)));
  let parent = path.dirname(output);
  while (!(await fs.lstat(parent).catch((err) => {
    if (err.code !== "ENOENT") throw err;
    return null;
  }))) parent = path.dirname(parent);
  const target = path.resolve(await fs.realpath(parent), path.relative(parent, output));
  if (isCredentialPath(output) || isCredentialPath(target) || target === source ||
      (roots.length && !resolvedRoots.some((root) => isPathInside(target, root)))) {
    throw new ArtCraftPathError("OUTSIDE_ROOTS", "Choose a separate output inside the authorized workspace");
  }
  const current = await fs.lstat(target).catch((err) => {
    if (err.code !== "ENOENT") throw err;
    return null;
  });
  if (current && (!current.isFile() || current.nlink !== 1)) throw new ArtCraftPathError("INVALID_PATH", "Unsafe output target");
  return target;
}

export async function sha256File(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  const handle = await fs.open(filePath, "r");
  try {
    const buf = Buffer.allocUnsafe(64 * 1024);
    while (true) {
      const { bytesRead } = await handle.read(buf, 0, buf.length, null);
      if (bytesRead <= 0) break;
      hash.update(buf.subarray(0, bytesRead));
    }
    return hash.digest("hex");
  } finally {
    await handle.close();
  }
}

export async function atomicWriteJson(filePath: string, data: unknown): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
  await fs.rename(tmp, filePath);
}
