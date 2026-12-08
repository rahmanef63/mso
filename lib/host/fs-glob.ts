import { promises as fs } from "node:fs";
import type { Dirent } from "node:fs";
import path from "node:path";
import { descriptorPath, openReadableHandle, pinDirectory, type PinnedDirectory } from "./fs-descriptors";
import { HostError } from "./host-error";
import { credentialRoots } from "./path-credentials";
import { isCredentialPath, resolveReadable } from "./paths";

const DEFAULT_MAX_RESULTS = 200;
const HARD_CAP_MAX_RESULTS = 1000;
const MAX_GLOB_PATTERN_LENGTH = 512;
const MAX_GLOB_WILDCARDS = 16;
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

/**
 * Minimal glob-to-RegExp converter.
 *
 * Supported syntax:
 * - `*`: matches any characters within one path segment (stops at `/`)
 * - `**`: matches zero or more path segments across `/`
 * - `?`: matches any single character except `/`
 * - `[...]`: character classes (e.g. `[a-z]`, `[0-9]`), including negation `[!abc]` or `[^abc]`
 *
 * NOT supported syntax:
 * - Brace expansion (e.g. `{ts,tsx}`)
 * - Extended globbing (e.g. `+(...)`, `@(...)`, `!(...)`, `?(...)`)
 * - Multi-segment wildcards embedded in words (e.g. `a**b`)
 * - Escaped backslash literals
 */
export function globToRegExp(pattern: string): RegExp {
  if (pattern.length > MAX_GLOB_PATTERN_LENGTH) {
    throw new HostError("Glob pattern too long");
  }
  const p = pattern
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/\*{3,}/g, "**")
    .replace(/(?:\*\*\/)+/g, "**/");
  let s = "^", i = 0, wildcards = 0;
  while (i < p.length) {
    const c = p[i];
    if (c === "*") {
      if (++wildcards > MAX_GLOB_WILDCARDS) {
        throw new HostError("Glob pattern too complex");
      }
      if (p[i + 1] === "*") {
        i += 2;
        if (p[i] === "/") { s += "(?:.*\\/)?"; i++; }
        else s += ".*";
      } else { s += "[^\\/]*"; i++; }
    } else if (c === "?") { s += "[^\\/]"; i++; }
    else if (c === "[") {
      let j = i + 1, content = "";
      if (j < p.length && (p[j] === "!" || p[j] === "^")) { content += "^"; j++; }
      if (j < p.length && p[j] === "]") { content += "\\]"; j++; }
      while (j < p.length && p[j] !== "]") content += p[j] === "\\" ? (j++, "\\" + (p[j++] ?? "")) : p[j++];
      if (j < p.length) { s += `[${content}]`; i = j + 1; }
      else { s += "\\["; i++; }
    } else if ("/.^$+(){}[]|\\".includes(c)) { s += "\\" + c; i++; }
    else { s += c; i++; }
  }
  return new RegExp(s + "$");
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

export async function walkFiles(
  root: string,
  onFile: (filePath: string, openTarget: string) => Promise<boolean>,
): Promise<void> {
  const credRoots = credentialRoots();

  async function walk(held: PinnedDirectory, realDir: string): Promise<boolean> {
    let entries: Dirent[];
    try {
      entries = await fs.readdir(`/proc/self/fd/${held.handle.fd}`, { withFileTypes: true });
    } catch {
      return true;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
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
    return;
  }

  const handle = await openReadableHandle(root, false);
  try {
    if ((await handle.stat()).isFile()) await onFile(root, root);
  } finally {
    await handle.close().catch(() => undefined);
  }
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

  const regex = globToRegExp(pattern);
  const paths: string[] = [];
  let truncated = false;
  let reason: string | undefined;

  await walkFiles(resolvedRoot, async (filePath, openTarget) => {
    const relPath = path.relative(resolvedRoot, filePath).replace(/\\/g, "/");
    if (regex.test(relPath)) {
      if (!(await isReadableRegularFile(openTarget))) return true;
      paths.push(filePath);
      if (paths.length >= maxResults) {
        truncated = true;
        reason = "max_results limit reached";
        return false;
      }
    }
    return true;
  });

  paths.sort((a, b) => a.localeCompare(b));
  return { paths, truncated, ...(reason ? { reason } : {}) };
}
