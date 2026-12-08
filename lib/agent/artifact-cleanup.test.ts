import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AgentSession } from "./session-types";

const root = await fs.mkdtemp(path.join(os.tmpdir(), "mso-artifact-cleanup-"));
const sessionsDir = path.join(root, "sessions");
vi.stubEnv("OS_AGENT_SESSIONS_DIR", sessionsDir);
vi.resetModules();

const { principalHash, writeSessionFile, deleteSessionFile, invalidateSessionFilesCache } = await import("./session-files");
const { artifactPaths } = await import("./artifact-paths");
const { prepareSessionArtifacts } = await import("./artifact-session");
const { saveSessionArtifact } = await import("./artifacts");
const { readArtifactManifest, writeArtifactManifest } = await import("./artifact-manifest");
const { sessionPreservation, updateSessionPreservation } = await import("./session-preservation");
const {
  artifactMaintenanceDisabledReason, cleanupSessionArtifacts, getArtifactCleanupStatus,
  pruneOrphanArtifactDir, pruneSessionArtifacts, resetArtifactMaintenanceForTest, startArtifactMaintenance,
} = await import("./artifact-cleanup");

const principal = "mcp-client:cleanup-test";
const ownerHash = principalHash(principal);
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lZsAAAAASUVORK5CYII=", "base64");
const meta = { project: "mso", feature: "audit", environment: "prod", locale: "en", width: 390, height: 844, producer: "playwright" as const };

async function seedSession(id: string, updatedAt: string): Promise<void> {
  const row: AgentSession = {
    id, principalHash: ownerHash, source: "mcp", name: `s-${id.slice(-8)}`,
    title: "Cleanup test", titleSource: "manual", createdAt: updatedAt, updatedAt,
    memorySnapshot: { capturedAt: updatedAt, user: "", memory: "" },
    history: [], events: [], eventSeqBase: 0, estimatedTokens: 0, lifetimeEstimatedTokens: 0,
    compactThresholdTokens: 700_000, compactionCount: 0, archiveCount: 0,
  };
  await writeSessionFile(row);
}

async function createAgedOrphan(id: string, ageDays = 10, withIncomingFile = true): Promise<ReturnType<typeof artifactPaths>> {
  const oldDate = new Date(Date.now() - ageDays * 86_400_000);
  const oldIso = oldDate.toISOString();
  const owner = { id, principalHash: ownerHash };
  await seedSession(id, oldIso);
  await prepareSessionArtifacts(owner);
  await saveSessionArtifact(owner, png, meta);
  const m = await readArtifactManifest(owner);
  m.updatedAt = oldIso; m.leaseUntil = oldIso;
  await writeArtifactManifest(owner, m);
  const p = artifactPaths(owner);
  if (withIncomingFile) {
    const incomingFile = path.join(p.incoming, "raw-capture.png");
    await fs.writeFile(incomingFile, png, { mode: 0o600 });
    await fs.utimes(incomingFile, oldDate, oldDate);
  }
  for (const dir of [p.screenshots, p.reports]) {
    for (const name of await fs.readdir(dir).catch(() => [])) await fs.utimes(path.join(dir, name), oldDate, oldDate);
  }
  await fs.utimes(p.manifest, oldDate, oldDate);
  await deleteSessionFile(id);
  return p;
}

describe("artifact cleanup, orphan pruning, cursor pagination & maintenance status [PM8]", () => {
  beforeEach(async () => {
    resetArtifactMaintenanceForTest();
    invalidateSessionFilesCache();
    await fs.rm(sessionsDir, { recursive: true, force: true });
    await fs.mkdir(sessionsDir, { recursive: true, mode: 0o700 });
  });

  afterAll(async () => {
    resetArtifactMaintenanceForTest();
    vi.unstubAllEnvs();
    await fs.rm(root, { recursive: true, force: true });
  });

  it("skips scanning artifact files when a live session is protected", async () => {
    const id = "20261201_010000_00000001";
    const oldIso = new Date(Date.now() - 10 * 86_400_000).toISOString();
    const owner = { id, principalHash: ownerHash };
    await seedSession(id, oldIso);
    await prepareSessionArtifacts(owner);
    await saveSessionArtifact(owner, png, meta);
    const m = await readArtifactManifest(owner);
    m.updatedAt = oldIso; m.leaseUntil = oldIso;
    await writeArtifactManifest(owner, m);

    // Put an unknown file in the dir: if scan ran before preservation check, state would be "unknown-files".
    const p = artifactPaths(owner);
    await fs.writeFile(path.join(p.directory, "unexpected.txt"), "keep", { mode: 0o600 });
    expect(await pruneSessionArtifacts(owner, false)).toMatchObject({ state: "protected", bytes: 0 });
    await expect(fs.stat(p.directory)).resolves.toBeTruthy();
  });

  it("safely previews and removes aged orphan temp directories and empty principal dir", async () => {
    const p = await createAgedOrphan("20261201_020000_00000002", 10);

    const preview = await cleanupSessionArtifacts({ principal, dryRun: true });
    expect(preview.checked).toBe(1);
    expect(preview.counts.wouldRemoveOrphans).toBe(1);
    expect(preview.counts.bytesReclaimable).toBeGreaterThan(0);
    expect(preview.counts.removedOrphans).toBe(0);
    await expect(fs.stat(p.directory)).resolves.toBeTruthy();

    const applied = await cleanupSessionArtifacts({ principal, dryRun: false });
    expect(applied.counts.removedOrphans).toBe(1);
    expect(applied.counts.bytesReclaimed).toBe(preview.counts.bytesReclaimable);
    await expect(fs.stat(p.directory)).rejects.toThrow();
    await expect(fs.stat(p.principal)).rejects.toThrow();
  });

  it("preserves orphan directories fail-closed when pinned, recent, or containing unsafe files", async () => {
    // 1. Pinned orphan is protected.
    const pinnedId = "20261201_030000_00000001";
    const pPinned = await createAgedOrphan(pinnedId, 10);
    const pres = await sessionPreservation(pinnedId);
    await updateSessionPreservation(pinnedId, pres.revision, { pinned: true });
    expect((await pruneOrphanArtifactDir({ id: pinnedId, principalHash: ownerHash }, false)).state).toBe("protected");
    await expect(fs.stat(pPinned.directory)).resolves.toBeTruthy();

    // 2. Recent file mtime blocks orphan removal.
    const recentId = "20261201_030000_00000002";
    const pRecent = await createAgedOrphan(recentId, 10);
    await fs.utimes(path.join(pRecent.incoming, "raw-capture.png"), new Date(), new Date());
    expect((await pruneOrphanArtifactDir({ id: recentId, principalHash: ownerHash }, false)).state).toBe("recent-files");

    // 3. Unknown root file blocks orphan removal.
    const unknownId = "20261201_030000_00000003";
    const pUnknown = await createAgedOrphan(unknownId, 10);
    await fs.writeFile(path.join(pUnknown.directory, "foreign.bin"), "x", { mode: 0o600 });
    expect((await pruneOrphanArtifactDir({ id: unknownId, principalHash: ownerHash }, false)).state).toBe("unknown-files");

    // 4. Broad permissions (0o644) on artifact file blocks orphan removal.
    const modeId = "20261201_030000_00000004";
    const pMode = await createAgedOrphan(modeId, 10);
    await fs.chmod(path.join(pMode.incoming, "raw-capture.png"), 0o644);
    expect((await pruneOrphanArtifactDir({ id: modeId, principalHash: ownerHash }, false)).state).toBe("unsafe-files");

    // 5. Symlinked manifest fails closed without touching target.
    const symId = "20261201_030000_00000005";
    const pSym = await createAgedOrphan(symId, 10);
    const outside = path.join(root, "outside-manifest.json");
    await fs.writeFile(outside, await fs.readFile(pSym.manifest), { mode: 0o600 });
    await fs.unlink(pSym.manifest);
    await fs.symlink(outside, pSym.manifest);
    expect((await pruneOrphanArtifactDir({ id: symId, principalHash: ownerHash }, false)).state).toBe("unsafe-files");
    await expect(fs.stat(outside)).resolves.toBeTruthy();
  });

  it("paginates bounded batches using cursor and excludes currentSessionId", async () => {
    const ids = ["00000001", "00000002", "00000003", "00000004", "00000005"].map((s) => `20261201_040000_${s}`);
    for (const id of ids) await createAgedOrphan(id, 10, false);

    const seen: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const page = await cleanupSessionArtifacts({ principal, currentSessionId: ids[2], dryRun: true, batchSize: 2, cursor });
      pages += 1;
      seen.push(...page.results.map((r) => r.sessionId));
      cursor = page.nextCursor;
      expect(page.remaining).toBe(pages === 1 ? 2 : 0);
    } while (cursor);

    expect(pages).toBe(2);
    expect(seen).toEqual([ids[0], ids[1], ids[3], ids[4]]);
  });

  it("enables maintenance when NODE_ENV is unset in prod [H3] and disables in test/dev/MSO_DEV", () => {
    expect(artifactMaintenanceDisabledReason({})).toBeNull();
    expect(artifactMaintenanceDisabledReason({ NODE_ENV: "production" })).toBeNull();
    expect(artifactMaintenanceDisabledReason({ MSO_DEV: "0" })).toBeNull();
    expect(artifactMaintenanceDisabledReason({ VITEST: "true" })).toBe("vitest");
    expect(artifactMaintenanceDisabledReason({ NODE_ENV: "test" })).toBe("test");
    expect(artifactMaintenanceDisabledReason({ NODE_ENV: "development" })).toBe("development");
    expect(artifactMaintenanceDisabledReason({ MSO_DEV: "1" })).toBe("dev-mode");
    expect(artifactMaintenanceDisabledReason({ MSO_DEV: "true" })).toBe("dev-mode");
  });

  it("surfaces operator cleanup status for disabled and active maintenance runs", async () => {
    expect(startArtifactMaintenance({ env: { MSO_DEV: "1" } })).toBe(false);
    expect(getArtifactCleanupStatus()).toMatchObject({ maintenanceStarted: false, disabledReason: "dev-mode", runs: 0 });

    await createAgedOrphan("20261201_050000_00000001", 10, true);
    await createAgedOrphan("20261201_050000_00000002", 10, true);
    expect(startArtifactMaintenance({ env: {}, batchSize: 1, intervalMs: 60_000 })).toBe(true);
    expect(startArtifactMaintenance({ env: {}, batchSize: 1, intervalMs: 60_000 })).toBe(false);

    await vi.waitFor(() => {
      const s = getArtifactCleanupStatus();
      expect(s.runs).toBeGreaterThanOrEqual(1);
      expect(s.running).toBe(false);
    }, { timeout: 5_000 });

    const s = getArtifactCleanupStatus();
    expect(s).toMatchObject({
      maintenanceStarted: true,
      disabledReason: undefined,
      lastError: undefined,
      lastSummary: { checked: 1, remaining: 1, removedOrphans: 1 },
    });
    expect(s.lastRunAt).toBeTruthy();
    expect(s.cursor).toContain("20261201_050000_00000001");
  });
});
