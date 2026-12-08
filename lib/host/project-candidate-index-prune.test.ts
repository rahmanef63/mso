import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  candidateIndexCacheFile,
  pruneCandidateIndexCache,
  touchCandidateIndexCacheEntry,
} from "./project-candidate-index-prune";

const root = await fs.mkdtemp(path.join(os.tmpdir(), "mso-candidate-prune-"));
const cacheDir = path.join(root, "cache");
vi.stubEnv("OS_FS_READ_ROOTS", root);
vi.stubEnv("MSO_CANDIDATE_INDEX_DIR", cacheDir);

const { projectCandidateRevision, searchProjectCandidateIndex } = await import("./project-candidate-index");

async function writeCacheEntry(projectPath: string, sizeBytes: number, mtimeMs: number): Promise<string> {
  await fs.mkdir(cacheDir, { recursive: true, mode: 0o700 });
  const file = candidateIndexCacheFile(projectPath, cacheDir);
  await fs.writeFile(file, "x".repeat(sizeBytes), { mode: 0o600 });
  const ts = new Date(mtimeMs);
  await fs.utimes(file, ts, ts);
  return file;
}

describe("project candidate index revision & LRU pruning [PL2]", () => {
  beforeEach(async () => {
    await fs.rm(cacheDir, { recursive: true, force: true });
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await fs.rm(root, { recursive: true, force: true });
  });

  it("derives stable revision from git HEAD, branch, and sorted mtimes without busting on git.changes", () => {
    const clean = projectCandidateRevision({ git: { head: { sha: "abc123" }, branch: "main", changes: [] } });
    const dirty = projectCandidateRevision({
      git: { head: { sha: "abc123" }, branch: "main", changes: [{ path: "a.ts", status: "M" }] },
    });
    expect(dirty).toBe(clean);

    const movedHead = projectCandidateRevision({ git: { head: { sha: "def456" }, branch: "main" } });
    expect(movedHead).not.toBe(clean);

    const movedBranch = projectCandidateRevision({ git: { head: { sha: "abc123" }, branch: "feat/x" } });
    expect(movedBranch).not.toBe(clean);

    // Mtime map order does not affect hash; non-finite values are ignored; changed mtime invalidates.
    const m1 = projectCandidateRevision(
      { git: { head: { sha: "abc123" }, branch: "main" } },
      { mtimes: { b: 200, a: 100, bad: Number.NaN, inf: Number.POSITIVE_INFINITY } },
    );
    const m2 = projectCandidateRevision(
      { git: { head: { sha: "abc123" }, branch: "main" } },
      { mtimes: { a: 100, b: 200 } },
    );
    const m3 = projectCandidateRevision(
      { git: { head: { sha: "abc123" }, branch: "main" } },
      { mtimes: { a: 100, b: 201 } },
    );
    expect(m1).toBe(m2);
    expect(m1).not.toBe(clean);
    expect(m3).not.toBe(m1);
  });

  it("reuses cached index across dirty working-tree edits and updates LRU mtime on hit", async () => {
    const proj = path.join(root, "repo-hit");
    await fs.mkdir(path.join(proj, "src"), { recursive: true });
    await fs.writeFile(path.join(proj, "src", "app.ts"), "export const alpha = 1;\n");

    const rev1 = projectCandidateRevision({ git: { head: { sha: "111" }, branch: "main", changes: [] } });
    const first = await searchProjectCandidateIndex({ projectPath: proj, query: "app", revision: rev1 });
    expect(first.rebuilt).toBe(true);

    // Backdate cache file so we can verify touch bumps mtime on cache hit.
    const file = candidateIndexCacheFile(proj, cacheDir);
    const old = new Date(Date.now() - 120_000);
    await fs.utimes(file, old, old);

    // Editing file content changes git.changes but keeps same HEAD and directory mtimes -> cache hit!
    await fs.writeFile(path.join(proj, "src", "app.ts"), "export const alpha = 2;\n");
    const rev2 = projectCandidateRevision({
      git: { head: { sha: "111" }, branch: "main", changes: [{ path: "src/app.ts", status: "M" }] },
    });
    const second = await searchProjectCandidateIndex({ projectPath: proj, query: "app", revision: rev2 });
    expect(second.rebuilt).toBe(false);
    expect((await fs.stat(file)).mtimeMs).toBeGreaterThan(old.getTime() + 60_000);
  });

  it("evicts least-recently-used entries by maxEntries and maxBytes while preserving touched and pinned entries", async () => {
    const baseNow = 1_700_000_000_000;
    const p1 = path.join(root, "proj-1");
    const p2 = path.join(root, "proj-2");
    const p3 = path.join(root, "proj-3");
    const p4 = path.join(root, "proj-4");

    const f1 = await writeCacheEntry(p1, 1000, baseNow - 40_000);
    const f2 = await writeCacheEntry(p2, 1000, baseNow - 30_000);
    const f3 = await writeCacheEntry(p3, 1000, baseNow - 20_000);
    const f4 = await writeCacheEntry(p4, 1000, baseNow - 10_000);

    // Touch p1 so it becomes the most recently used entry; p2 is now the oldest.
    await touchCandidateIndexCacheEntry(p1, cacheDir, baseNow);

    const byCount = await pruneCandidateIndexCache({ cacheDir, maxEntries: 3, maxBytes: 10_000, now: baseNow });
    expect(byCount).toEqual({ kept: 3, removed: 1, remainingBytes: 3000, removedBytes: 1000 });
    await expect(fs.stat(f2)).rejects.toThrow();
    await expect(fs.stat(f1)).resolves.toBeTruthy();
    await expect(fs.stat(f3)).resolves.toBeTruthy();
    await expect(fs.stat(f4)).resolves.toBeTruthy();

    // Enforce maxBytes = 2000 while pinning p3 (oldest remaining): p3 + p1 survive, p4 evicted? Wait:
    // Order: p3 (pinned), p1 (newest), p4 (older) -> p3 + p1 fit (2000 bytes), p4 evicted!
    const byBytes = await pruneCandidateIndexCache({
      cacheDir,
      maxEntries: 10,
      maxBytes: 2000,
      keepProjectPath: p3,
      now: baseNow,
    });
    expect(byBytes).toEqual({ kept: 2, removed: 1, remainingBytes: 2000, removedBytes: 1000 });
    await expect(fs.stat(f3)).resolves.toBeTruthy();
    await expect(fs.stat(f1)).resolves.toBeTruthy();
    await expect(fs.stat(f4)).rejects.toThrow();
  });

  it("removes stale cache temp files while ignoring fresh temps, non-cache files, and symlinks", async () => {
    const baseNow = 1_700_000_000_000;
    await fs.mkdir(cacheDir, { recursive: true, mode: 0o700 });

    const staleTmp = path.join(cacheDir, "aaaaaaaaaaaaaaaaaaaaaaaa.json.123.tmp");
    const freshTmp = path.join(cacheDir, "bbbbbbbbbbbbbbbbbbbbbbbb.json.123.tmp");
    const unrelatedTmp = path.join(cacheDir, "unrelated.tmp");
    const targetFile = path.join(root, "outside-target.json");
    const symProject = path.join(root, "symlinked-proj");
    const symCacheFile = candidateIndexCacheFile(symProject, cacheDir);

    await fs.writeFile(staleTmp, "stale", { mode: 0o600 });
    await fs.utimes(staleTmp, new Date(baseNow - 20 * 60_000), new Date(baseNow - 20 * 60_000));
    await fs.writeFile(freshTmp, "fresh", { mode: 0o600 });
    await fs.utimes(freshTmp, new Date(baseNow - 30_000), new Date(baseNow - 30_000));
    await fs.writeFile(unrelatedTmp, "keep", { mode: 0o600 });
    await fs.utimes(unrelatedTmp, new Date(baseNow - 20 * 60_000), new Date(baseNow - 20 * 60_000));

    await fs.writeFile(targetFile, "outside", { mode: 0o600 });
    const oldTargetTs = new Date(baseNow - 99_000);
    await fs.utimes(targetFile, oldTargetTs, oldTargetTs);
    await fs.symlink(targetFile, symCacheFile);

    // Touching a symlinked cache entry must NOT follow the symlink or alter the target's mtime.
    await touchCandidateIndexCacheEntry(symProject, cacheDir, baseNow);
    expect(Math.round((await fs.stat(targetFile)).mtimeMs)).toBe(Math.round(oldTargetTs.getTime()));

    const res = await pruneCandidateIndexCache({ cacheDir, maxEntries: 1, maxBytes: 1, now: baseNow });
    expect(res).toEqual({ kept: 0, removed: 0, remainingBytes: 0, removedBytes: 0 });
    await expect(fs.stat(staleTmp)).rejects.toThrow();
    await expect(fs.stat(freshTmp)).resolves.toBeTruthy();
    await expect(fs.stat(unrelatedTmp)).resolves.toBeTruthy();
    await expect(fs.lstat(symCacheFile)).resolves.toBeTruthy();
    await expect(fs.stat(targetFile)).resolves.toBeTruthy();
  });

  it("handles a missing cache directory gracefully", async () => {
    const missing = path.join(root, "does-not-exist");
    expect(await pruneCandidateIndexCache({ cacheDir: missing })).toEqual({
      kept: 0,
      removed: 0,
      remainingBytes: 0,
      removedBytes: 0,
    });
  });
});
