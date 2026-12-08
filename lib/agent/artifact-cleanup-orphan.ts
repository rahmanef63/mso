import path from "node:path";
import { promises as fs } from "node:fs";
import { withSecurityStoreLock } from "@/lib/security-store-lock";
import { readSessionFile } from "./session-files";
import { readSessionPreservation } from "./session-preservation";
import { agentSessionsDir, SESSION_ID } from "./session-paths";
import { artifactPaths, artifactRetentionDays, type ArtifactOwner } from "./artifact-paths";
import { ensureArtifactDirectory } from "./artifact-io";
import { readArtifactManifest, ARTIFACT_FILE } from "./artifact-manifest";

const HASH64 = /^[a-f0-9]{64}$/;
const INCOMING_FILE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,179}\.(png|jpe?g|webp|json)$/;
const ALLOWED_ROOT_ENTRIES = new Set(["incoming", "screenshots", "reports", "manifest.json"]);

export type ArtifactCleanupItem = {
  sessionId: string;
  state: string;
  reason?: string;
  bytes: number;
  files?: number;
};

export type ArtifactCleanupCounts = {
  removed: number;
  wouldRemove: number;
  removedOrphans: number;
  wouldRemoveOrphans: number;
  protected: number;
  active: number;
  skippedUnsafe: number;
  bytesReclaimed: number;
  bytesReclaimable: number;
};

export type TempArtifactEntry = { key: string; ownerHash: string; sessionId: string };

export async function collectSafeArtifactFiles(
  p: ReturnType<typeof artifactPaths>,
  now: number,
  retentionMs: number,
): Promise<{ ok: true; files: string[]; bytes: number } | { ok: false; state: string }> {
  const rootEntries = await fs.readdir(p.directory);
  if (rootEntries.some((n) => !ALLOWED_ROOT_ENTRIES.has(n))) return { ok: false, state: "unknown-files" };
  const files: string[] = [];
  let bytes = 0;
  for (const dir of [p.incoming, p.screenshots, p.reports]) {
    if (!(await ensureArtifactDirectory(dir, p.root, false))) continue;
    const names = await fs.readdir(dir);
    if (names.length > 500) return { ok: false, state: "too-many-files" };
    for (const name of names) {
      const known = dir === p.incoming ? INCOMING_FILE.test(name) : ARTIFACT_FILE.test(name);
      const file = path.join(dir, name);
      const stat = await fs.lstat(file);
      if (
        !known ||
        name.includes("..") ||
        !stat.isFile() ||
        stat.isSymbolicLink() ||
        stat.nlink !== 1 ||
        (stat.mode & 0o077) !== 0 ||
        (typeof process.getuid === "function" && stat.uid !== process.getuid())
      ) {
        return { ok: false, state: "unsafe-files" };
      }
      if (now - stat.mtimeMs < retentionMs) return { ok: false, state: "recent-files" };
      files.push(file);
      bytes += stat.size;
    }
  }
  return { ok: true, files, bytes };
}

export async function unlinkSafeArtifactDir(
  p: ReturnType<typeof artifactPaths>,
  files: string[],
  tryRemovePrincipalDir: boolean,
): Promise<void> {
  for (const file of files) await fs.unlink(file);
  for (const dir of [p.incoming, p.screenshots, p.reports]) {
    await fs.rmdir(dir).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
  await fs.unlink(p.manifest).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  await fs.rmdir(p.directory);
  if (tryRemovePrincipalDir) {
    await fs.rmdir(p.principal).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT" && error.code !== "ENOTEMPTY" && error.code !== "EEXIST") throw error;
    });
  }
}

export async function pruneOrphanArtifactDir(
  owner: ArtifactOwner,
  dryRun = true,
  now = Date.now(),
): Promise<ArtifactCleanupItem> {
  const p = artifactPaths(owner);
  if (!(await ensureArtifactDirectory(p.directory, p.root, false))) {
    return { sessionId: owner.id, state: "absent", bytes: 0 };
  }
  return withSecurityStoreLock(p.ownerLock, async () => {
    let removedOrphan = false;
    const item = await withSecurityStoreLock(p.lock, async (): Promise<ArtifactCleanupItem> => {
      if ((await readSessionFile(owner.id)) !== null) {
        return { sessionId: owner.id, state: "active", bytes: 0 };
      }
      try {
        const preservation = await readSessionPreservation(owner.id);
        if (preservation?.pinned) {
          return { sessionId: owner.id, state: "protected", reason: "pinned", bytes: 0 };
        }
      } catch {
        return { sessionId: owner.id, state: "protected", reason: "preservation-unavailable", bytes: 0 };
      }
      const retentionMs = artifactRetentionDays() * 86_400_000;
      const manifestStat = await fs.lstat(p.manifest).catch(() => null);
      if (manifestStat) {
        if (
          !manifestStat.isFile() ||
          manifestStat.isSymbolicLink() ||
          manifestStat.nlink !== 1 ||
          (manifestStat.mode & 0o077) !== 0 ||
          (typeof process.getuid === "function" && manifestStat.uid !== process.getuid())
        ) {
          return { sessionId: owner.id, state: "unsafe-files", bytes: 0 };
        }
        const m = await readArtifactManifest(owner);
        if (Date.parse(m.leaseUntil) > now || now - Date.parse(m.updatedAt) < retentionMs) {
          return { sessionId: owner.id, state: "active", bytes: 0 };
        }
        if (now - manifestStat.mtimeMs < retentionMs) {
          return { sessionId: owner.id, state: "recent-files", bytes: 0 };
        }
      }
      const collected = await collectSafeArtifactFiles(p, now, retentionMs);
      if (!collected.ok) return { sessionId: owner.id, state: collected.state, bytes: 0 };
      if (!manifestStat && collected.files.length === 0) {
        const dirStat = await fs.lstat(p.directory);
        if (now - dirStat.mtimeMs < retentionMs) return { sessionId: owner.id, state: "recent-files", bytes: 0 };
      }
      if (dryRun) {
        return { sessionId: owner.id, state: "would-remove-orphan", bytes: collected.bytes, files: collected.files.length };
      }
      await unlinkSafeArtifactDir(p, collected.files, false);
      removedOrphan = true;
      return { sessionId: owner.id, state: "removed-orphan", bytes: collected.bytes, files: collected.files.length };
    });
    if (removedOrphan) {
      await fs.rmdir(p.principal).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT" && error.code !== "ENOTEMPTY" && error.code !== "EEXIST") throw error;
      });
    }
    return item;
  });
}

export async function enumerateTempArtifactOwners(ownerFilter?: string): Promise<TempArtifactEntry[]> {
  const root = agentSessionsDir();
  const tempDir = path.join(root, "temp");
  if (!(await ensureArtifactDirectory(tempDir, root, false))) return [];
  let owners: string[];
  if (ownerFilter) {
    if (!HASH64.test(ownerFilter)) return [];
    owners = [ownerFilter];
  } else {
    const names = await fs.readdir(tempDir).catch(() => []);
    owners = names.filter((name) => HASH64.test(name)).sort();
  }
  const entries: TempArtifactEntry[] = [];
  for (const ownerHash of owners) {
    const ownerDir = path.join(tempDir, ownerHash);
    if (!(await ensureArtifactDirectory(ownerDir, root, false))) continue;
    const sessions = (await fs.readdir(ownerDir).catch(() => []))
      .filter((name) => SESSION_ID.test(name))
      .sort();
    for (const sessionId of sessions) {
      entries.push({ key: `${ownerHash}/${sessionId}`, ownerHash, sessionId });
    }
  }
  return entries;
}

export function summarizeCleanupCounts(results: ArtifactCleanupItem[]): ArtifactCleanupCounts {
  const counts: ArtifactCleanupCounts = {
    removed: 0, wouldRemove: 0, removedOrphans: 0, wouldRemoveOrphans: 0,
    protected: 0, active: 0, skippedUnsafe: 0, bytesReclaimed: 0, bytesReclaimable: 0,
  };
  for (const row of results) {
    if (row.state === "removed") { counts.removed += 1; counts.bytesReclaimed += row.bytes; }
    else if (row.state === "would-remove") { counts.wouldRemove += 1; counts.bytesReclaimable += row.bytes; }
    else if (row.state === "removed-orphan") { counts.removedOrphans += 1; counts.bytesReclaimed += row.bytes; }
    else if (row.state === "would-remove-orphan") { counts.wouldRemoveOrphans += 1; counts.bytesReclaimable += row.bytes; }
    else if (row.state === "protected") counts.protected += 1;
    else if (row.state === "active" || row.state === "recent-files" || row.state === "absent") counts.active += 1;
    else counts.skippedUnsafe += 1;
  }
  return counts;
}
