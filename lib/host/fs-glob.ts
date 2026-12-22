import { promises as fs } from "node:fs";
import type { Dirent } from "node:fs";
import path from "node:path";
import { descriptorPath, openReadableHandle, pinDirectory, type PinnedDirectory } from "./fs-descriptors";
import { globMatcher, globToRegExp } from "./fs-glob-match";
import { HostError } from "./host-error";
import { credentialRoots } from "./path-credentials";
import { isCredentialPath, resolveReadable } from "./paths";

export { globMatcher, globToRegExp };

const DEFAULT_MAX_RESULTS = 200;
const HARD_CAP_MAX_RESULTS = 1000;
const GLOB_TIME_MS = 10_000;
const SKIP_DIRS = new Set(["node_modules", ".git", ".next", "coverage"]);

export interface GlobResult {
  paths: string[];
  truncated: boolean;
  reason?: string;
}

export interface GlobInput {
  pattern: string;
  path?: string;
  max_results?: number;
  maxResults?: number;
}

async function isReadableRegularFile(openTarget: string): Promise<boolean> {
  let handle;
  try {
    handle = await openReadableHandle(openTarget, false);
    return (await handle.stat()).isFile();
  } catch {
    return false;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

/** Returns true when the deadline, not the callback or the end of the tree, stopped the walk. */
export async function walkFiles(
  root: string,
  onFile: (filePath: string, openTarget: string) => Promise<boolean>,
  deadlineAt: number,
): Promise<boolean> {
  const credRoots = credentialRoots();
  let expired = false;

  async function walk(held: PinnedDirectory, realDir: string): Promise<boolean> {
    let entries: Dirent[];
    try {
      entries = await fs.readdir(`/proc/self/fd/${held.handle.fd}`, { withFileTypes: true });
    } catch {
      return true;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (Date.now() > deadlineAt) { expired = true; return false; }
      if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue;
      const childReal = path.join(realDir, entry.name);
      if (isCredentialPath(childReal, credRoots)) continue;
      let pinnedChild: string;
      try {
        pinnedChild = await held.child(entry.name);
      } catch {
        continue;
      }
      if (entry.isDirectory()) {
        let childHeld: PinnedDirectory | null = null;
        try {
          childHeld = await pinDirectory(pinnedChild, false);
        } catch {
          continue;
        }
        try {
          const childDir = await descriptorPath(childHeld.handle, false);
          if (!(await walk(childHeld, childDir))) return false;
        } finally {
          await childHeld.handle.close().catch(() => undefined);
        }
      } else if (entry.isFile()) {
        if (!(await onFile(childReal, pinnedChild))) return false;
      } else if (entry.isSymbolicLink()) {
        const readable = await resolveReadable(childReal).catch(() => null);
        if (!readable || isCredentialPath(readable, credRoots)) continue;
        if (await isReadableRegularFile(readable)) {
          if (!(await onFile(childReal, readable))) return false;
        }
      }
    }
    return true;
  }

  let rootDir: PinnedDirectory | null = null;
  try {
    rootDir = await pinDirectory(root, false);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOTDIR" && code !== "ELOOP") throw error;
  }

  if (rootDir) {
    try {
      const realRoot = await descriptorPath(rootDir.handle, false);
      await walk(rootDir, realRoot);
    } finally {
      await rootDir.handle.close().catch(() => undefined);
    }
    return expired;
  }

  const handle = await openReadableHandle(root, false);
  try {
    if ((await handle.stat()).isFile()) await onFile(root, root);
  } finally {
    await handle.close().catch(() => undefined);
  }
  return expired;
}

export async function globFs(input: GlobInput): Promise<GlobResult> {
  const { pattern, path: requestedPath } = input;
  const rawMax = input.max_results ?? input.maxResults ?? DEFAULT_MAX_RESULTS;
  const maxResults = Math.max(1, Math.min(HARD_CAP_MAX_RESULTS, Number.isFinite(rawMax) ? Math.trunc(rawMax) : DEFAULT_MAX_RESULTS));

  if (!pattern || typeof pattern !== "string") {
    throw new HostError("pattern must be a non-empty string");
  }

  const targetRoot = requestedPath && requestedPath.trim() ? requestedPath.trim() : process.cwd();
  const resolvedRoot = await resolveReadable(targetRoot);

  const matches = globMatcher(pattern);
  const paths: string[] = [];
  let truncated = false;
  let reason: string | undefined;

  const expired = await walkFiles(resolvedRoot, async (filePath, openTarget) => {
    const relPath = path.relative(resolvedRoot, filePath).replace(/\\/g, "/");
    if (matches(relPath)) {
      if (!(await isReadableRegularFile(openTarget))) return true;
      paths.push(filePath);
      if (paths.length >= maxResults) {
        truncated = true;
        reason = "max_results limit reached";
        return false;
      }
    }
    return true;
  }, Date.now() + GLOB_TIME_MS);
  if (expired) { truncated = true; reason = "time limit reached; narrow the path"; }

  paths.sort((a, b) => a.localeCompare(b));
  return { paths, truncated, ...(reason ? { reason } : {}) };
}
