import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

export const DEFAULT_MAX_CACHE_ENTRIES = 32;
export const DEFAULT_MAX_CACHE_BYTES = 16 * 1024 * 1024;
const DEFAULT_STALE_TMP_MS = 10 * 60_000;
const CACHE_JSON_NAME = /^[a-f0-9]{24}\.json$/;
const CACHE_TMP_NAME = /^[a-f0-9]{24}\.json\.[^/]+\.tmp$/;

export type CandidateCachePruneResult = {
  kept: number;
  removed: number;
  remainingBytes: number;
  removedBytes: number;
};

export function candidateIndexCacheRoot(): string {
  return process.env.MSO_CANDIDATE_INDEX_DIR
    ? path.resolve(process.env.MSO_CANDIDATE_INDEX_DIR)
    : path.join(os.homedir(), ".mso", "cache", "candidate-index-v1");
}

export function candidateIndexCacheFile(projectPath: string, cacheDir = candidateIndexCacheRoot()): string {
  const key = createHash("sha256").update(path.resolve(projectPath)).digest("hex").slice(0, 24);
  return path.join(cacheDir, `${key}.json`);
}

export async function touchCandidateIndexCacheEntry(
  projectPath: string,
  cacheDir = candidateIndexCacheRoot(),
  now: Date | number = new Date(),
): Promise<void> {
  const file = candidateIndexCacheFile(projectPath, cacheDir);
  const stat = await fs.lstat(file).catch(() => null);
  if (!stat || stat.isSymbolicLink() || !stat.isFile()) return;
  if (typeof process.getuid === "function" && stat.uid !== process.getuid()) return;
  const ts = now instanceof Date ? now : new Date(now);
  await fs.utimes(file, ts, ts).catch(() => undefined);
}

export async function pruneCandidateIndexCache(options: {
  cacheDir?: string;
  maxEntries?: number;
  maxBytes?: number;
  keepProjectPath?: string;
  staleTempMaxAgeMs?: number;
  now?: number;
} = {}): Promise<CandidateCachePruneResult> {
  const dir = options.cacheDir ? path.resolve(options.cacheDir) : candidateIndexCacheRoot();
  const maxEntries = Math.max(1, Math.trunc(options.maxEntries ?? DEFAULT_MAX_CACHE_ENTRIES));
  const maxBytes = Math.max(1, Math.trunc(options.maxBytes ?? DEFAULT_MAX_CACHE_BYTES));
  const staleTempMaxAgeMs = Math.max(0, options.staleTempMaxAgeMs ?? DEFAULT_STALE_TMP_MS);
  const now = options.now ?? Date.now();
  const keepFile = options.keepProjectPath ? candidateIndexCacheFile(options.keepProjectPath, dir) : undefined;

  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { kept: 0, removed: 0, remainingBytes: 0, removedBytes: 0 };
    }
    throw error;
  }

  const entries: Array<{ file: string; name: string; size: number; mtimeMs: number; pinned: boolean }> = [];
  for (const name of names) {
    const file = path.join(dir, name);
    const stat = await fs.lstat(file).catch(() => null);
    if (!stat || stat.isSymbolicLink() || !stat.isFile()) continue;
    if (typeof process.getuid === "function" && stat.uid !== process.getuid()) continue;
    if (CACHE_TMP_NAME.test(name)) {
      if (now - stat.mtimeMs >= staleTempMaxAgeMs) await fs.unlink(file).catch(() => undefined);
      continue;
    }
    if (!CACHE_JSON_NAME.test(name)) continue;
    entries.push({ file, name, size: stat.size, mtimeMs: stat.mtimeMs, pinned: file === keepFile });
  }

  entries.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (b.mtimeMs !== a.mtimeMs) return b.mtimeMs - a.mtimeMs;
    return a.name.localeCompare(b.name);
  });

  let kept = 0;
  let remainingBytes = 0;
  let removed = 0;
  let removedBytes = 0;

  for (const entry of entries) {
    const fits = entry.pinned || (kept < maxEntries && remainingBytes + entry.size <= maxBytes);
    if (fits) {
      kept += 1;
      remainingBytes += entry.size;
      continue;
    }
    try {
      await fs.unlink(entry.file);
      removed += 1;
      removedBytes += entry.size;
    } catch {
      // Ignore concurrent unlink races.
    }
  }

  return { kept, removed, remainingBytes, removedBytes };
}
