import { sessionPreservation } from "./session-preservation";
import { withSecurityStoreLock } from "@/lib/security-store-lock";
import { readSessionFile, principalHash } from "./session-files";
import { artifactPaths, artifactRetentionDays, type ArtifactOwner } from "./artifact-paths";
import { ensureArtifactDirectory } from "./artifact-io";
import { readArtifactManifest } from "./artifact-manifest";
import {
  collectSafeArtifactFiles,
  enumerateTempArtifactOwners,
  pruneOrphanArtifactDir,
  summarizeCleanupCounts,
  unlinkSafeArtifactDir,
  type ArtifactCleanupCounts,
  type ArtifactCleanupItem,
} from "./artifact-cleanup-orphan";

export type { ArtifactCleanupCounts, ArtifactCleanupItem } from "./artifact-cleanup-orphan";
export { pruneOrphanArtifactDir } from "./artifact-cleanup-orphan";

export type ArtifactCleanupStatus = {
  maintenanceStarted: boolean;
  disabledReason?: string;
  running: boolean;
  runs: number;
  lastRunAt?: string;
  lastError?: string;
  cursor?: string;
  lastSummary?: ArtifactCleanupCounts & { checked: number; remaining: number };
};

/** Retention never recursively traverses an arbitrary directory. A corrupt manifest,
 * unknown file, symlink or recently active session causes a fail-closed skip. */
export async function pruneSessionArtifacts(
  owner: ArtifactOwner,
  dryRun = true,
  now = Date.now(),
): Promise<ArtifactCleanupItem> {
  const p = artifactPaths(owner);
  if (!(await ensureArtifactDirectory(p.directory, p.root, false))) {
    return { sessionId: owner.id, state: "absent", bytes: 0 };
  }
  return withSecurityStoreLock(p.ownerLock, () =>
    withSecurityStoreLock(p.lock, async () => {
      const session = await readSessionFile(owner.id);
      const m = await readArtifactManifest(owner);
      if (!session || session.principalHash !== owner.principalHash) throw new Error("artifact owner mismatch");
      const retentionMs = artifactRetentionDays() * 86_400_000;
      const latest = Math.max(Date.parse(session.updatedAt), Date.parse(m.updatedAt));
      if (Date.parse(m.leaseUntil) > now || now - latest < retentionMs) {
        return { sessionId: owner.id, state: "active", bytes: 0 };
      }
      const preservation = await sessionPreservation(owner.id);
      if (preservation.protected) {
        return { sessionId: owner.id, state: "protected", reason: preservation.reason, bytes: 0 };
      }
      const collected = await collectSafeArtifactFiles(p, now, retentionMs);
      if (!collected.ok) return { sessionId: owner.id, state: collected.state, bytes: 0 };
      if (dryRun) return { sessionId: owner.id, state: "would-remove", bytes: collected.bytes, files: collected.files.length };
      await unlinkSafeArtifactDir(p, collected.files, false);
      return { sessionId: owner.id, state: "removed", bytes: collected.bytes, files: collected.files.length };
    }),
  );
}

const yieldEventLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

export async function cleanupSessionArtifacts(options: {
  principal?: string;
  currentSessionId?: string;
  dryRun?: boolean;
  batchSize?: number;
  cursor?: string;
  now?: number;
} = {}) {
  const dryRun = options.dryRun !== false;
  const now = options.now ?? Date.now();
  const owner = options.principal ? principalHash(options.principal) : undefined;
  const batchSize = Math.max(1, Math.min(100, Math.trunc(options.batchSize ?? 50) || 50));
  const allCandidates = (await enumerateTempArtifactOwners(owner)).filter((entry) => entry.sessionId !== options.currentSessionId);
  const foundIndex = options.cursor
    ? allCandidates.findIndex((entry) => entry.key > options.cursor!)
    : 0;
  const effectiveStart = foundIndex === -1 ? allCandidates.length : foundIndex;
  const batch = allCandidates.slice(effectiveStart, effectiveStart + batchSize);
  const results: ArtifactCleanupItem[] = [];

  for (let i = 0; i < batch.length; i += 1) {
    if (i > 0 && i % 10 === 0) await yieldEventLoop();
    const entry = batch[i]!;
    const target: ArtifactOwner = { id: entry.sessionId, principalHash: entry.ownerHash };
    try {
      const session = await readSessionFile(entry.sessionId);
      if (session === null) {
        results.push(await pruneOrphanArtifactDir(target, dryRun, now));
      } else if (session.principalHash !== entry.ownerHash) {
        results.push({ sessionId: entry.sessionId, state: "unsafe-or-busy", bytes: 0 });
      } else {
        results.push(await pruneSessionArtifacts(target, dryRun, now));
      }
    } catch {
      results.push({ sessionId: entry.sessionId, state: "unsafe-or-busy", bytes: 0 });
    }
  }

  const remaining = Math.max(0, allCandidates.length - (effectiveStart + batch.length));
  const nextCursor = remaining > 0 && batch.length > 0 ? batch[batch.length - 1]!.key : undefined;
  const counts = summarizeCleanupCounts(results);
  return {
    dryRun,
    retentionDays: artifactRetentionDays(),
    checked: results.length,
    remaining,
    ...(nextCursor ? { nextCursor } : {}),
    counts,
    results,
  };
}

export function artifactMaintenanceDisabledReason(env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.VITEST) return "vitest";
  if (env.NODE_ENV === "test") return "test";
  if (env.NODE_ENV === "development") return "development";
  if (env.MSO_DEV === "1" || env.MSO_DEV === "true") return "dev-mode";
  return null;
}

let started = false;
let generation = 0;
let timer: ReturnType<typeof setInterval> | null = null;
let status: ArtifactCleanupStatus = { maintenanceStarted: false, running: false, runs: 0 };

export function getArtifactCleanupStatus(): ArtifactCleanupStatus {
  return { ...status, ...(status.lastSummary ? { lastSummary: { ...status.lastSummary } } : {}) };
}

export function resetArtifactMaintenanceForTest(): void {
  generation += 1;
  if (timer) clearInterval(timer);
  timer = null;
  started = false;
  status = { maintenanceStarted: false, running: false, runs: 0 };
}

export function startArtifactMaintenance(options: { intervalMs?: number; batchSize?: number; env?: NodeJS.ProcessEnv } = {}): boolean {
  if (started) return false;
  const disabledReason = artifactMaintenanceDisabledReason(options.env);
  if (disabledReason) {
    status = { ...status, maintenanceStarted: false, disabledReason };
    return false;
  }
  started = true;
  const myGeneration = ++generation;
  status = { ...status, maintenanceStarted: true, disabledReason: undefined };
  const batchSize = options.batchSize ?? 50;
  const run = async () => {
    if (myGeneration !== generation || status.running) return;
    status.running = true;
    try {
      const report = await cleanupSessionArtifacts({ dryRun: false, cursor: status.cursor, batchSize });
      if (myGeneration !== generation) return;
      status.runs += 1;
      status.lastRunAt = new Date().toISOString();
      status.lastError = undefined;
      status.cursor = report.nextCursor;
      status.lastSummary = { ...report.counts, checked: report.checked, remaining: report.remaining };
    } catch (error) {
      if (myGeneration !== generation) return;
      status.runs += 1;
      status.lastRunAt = new Date().toISOString();
      status.lastError = error instanceof Error ? error.message : "artifact cleanup failed";
    } finally {
      if (myGeneration === generation) status.running = false;
    }
  };
  void run().catch(() => undefined);
  timer = setInterval(() => void run().catch(() => undefined), options.intervalMs ?? 30 * 60_000);
  timer.unref();
  return true;
}
