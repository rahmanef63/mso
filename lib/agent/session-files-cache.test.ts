import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AgentSession } from "./session-types";

const root = await fs.mkdtemp(path.join(os.tmpdir(), "mso-session-files-cache-"));
vi.stubEnv("OS_AGENT_SESSIONS_DIR", root);
vi.resetModules();

const files = await import("./session-files");
const { SessionFilesCache, statMeta } = await import("./session-files-cache");

const ownerA = files.principalHash("mcp:owner-a");
const ownerB = files.principalHash("mcp:owner-b");

function makeSession(id: string, ownerHash: string, title = "Session"): AgentSession {
  const now = new Date().toISOString();
  return {
    id, principalHash: ownerHash, source: "mcp", name: `s-${id.slice(-8)}`,
    title, titleSource: "manual", createdAt: now, updatedAt: now,
    memorySnapshot: { capturedAt: now, user: "", memory: "baseline" },
    history: [{ role: "user", text: "hello" }],
    events: [{ at: now, kind: "created", detail: "init" }],
    eventSeqBase: 0, estimatedTokens: 0, lifetimeEstimatedTokens: 0,
    compactThresholdTokens: 700_000, compactionCount: 0, archiveCount: 0,
  };
}

describe("session-files per-owner cache [PH6]", () => {
  beforeEach(async () => {
    files.invalidateSessionFilesCache();
    files.resetSessionFilesCacheStats();
    await fs.rm(root, { recursive: true, force: true });
    await fs.mkdir(root, { recursive: true, mode: 0o700 });
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await fs.rm(root, { recursive: true, force: true });
  });

  it("caches scans, serves per-owner queries, and updates incrementally on write/delete without rescanning", async () => {
    const idA1 = "20261201_000001_aaaaaaaa";
    const idA2 = "20261201_000002_aaaaaaab";
    const idB1 = "20261201_000003_bbbbbbbb";
    await files.writeSessionFile(makeSession(idA1, ownerA, "A1"));
    await files.writeSessionFile(makeSession(idB1, ownerB, "B1"));

    // Cold list scans once; files already populated via writeSessionFile need 0 fileReads on sync.
    expect((await files.listSessionRecords()).map((r) => r.id)).toEqual([idA1, idB1]);
    expect(files.getSessionFilesCacheStats()).toMatchObject({ scans: 1, fileReads: 0, cachedSessions: 2, cachedOwners: 2 });

    // Repeated owner-scoped lists hit cache with 0 additional scans and 0 file reads.
    expect((await files.listOwnerSessionRecords(ownerA)).map((r) => r.id)).toEqual([idA1]);
    expect((await files.listOwnerSessionRecords(ownerB)).map((r) => r.id)).toEqual([idB1]);
    expect(files.getSessionFilesCacheStats().scans).toBe(1);
    expect(files.getSessionFilesCacheStats().cacheHits).toBeGreaterThanOrEqual(2);

    // Incremental write adds to ownerA index without triggering a directory rescan.
    await files.writeSessionFile(makeSession(idA2, ownerA, "A2"));
    expect((await files.listOwnerSessionRecords(ownerA)).map((r) => r.id)).toEqual([idA1, idA2]);
    expect(files.getSessionFilesCacheStats()).toMatchObject({ scans: 1, fileReads: 0 });

    // Updating an existing session refreshes cached data without rescanning.
    await files.writeSessionFile(makeSession(idA1, ownerA, "A1-updated"));
    expect((await files.listOwnerSessionRecords(ownerA)).find((r) => r.id === idA1)?.title).toBe("A1-updated");
    expect(files.getSessionFilesCacheStats().scans).toBe(1);

    // Incremental delete removes from both byId and byOwner without rescanning.
    expect(await files.deleteSessionFile(idB1)).toBe(true);
    expect(await files.deleteSessionFile(idB1)).toBe(false);
    expect(await files.listOwnerSessionRecords(ownerB)).toEqual([]);
    expect(files.getSessionFilesCacheStats()).toMatchObject({ cachedOwners: 1, scans: 1 });
    await expect(files.listOwnerSessionRecords("not-a-hash")).rejects.toThrow("invalid agent session owner hash");
  });

  it("deep-clones cached records so caller mutations never corrupt the cache", async () => {
    const id = "20261201_000010_cccccccc";
    await files.writeSessionFile(makeSession(id, ownerA, "Immutable"));
    const listed = await files.listOwnerSessionRecords(ownerA);
    listed[0]!.events.push({ at: new Date().toISOString(), kind: "note", detail: "mutated" });
    listed[0]!.history.push({ role: "assistant", text: "mutated" });
    listed[0]!.memorySnapshot.memory = "mutated";

    const again = await files.listOwnerSessionRecords(ownerA);
    expect(again[0]!.events).toHaveLength(1);
    expect(again[0]!.history).toHaveLength(1);
    expect(again[0]!.memorySnapshot.memory).toBe("baseline");
  });

  it("detects external atomic creates, updates, and deletes while only re-reading changed files", async () => {
    const id1 = "20261201_000020_dddd0001";
    const id2 = "20261201_000021_dddd0002";
    const idExt = "20261201_000022_dddd0003";
    await files.writeSessionFile(makeSession(id1, ownerA, "One"));
    await files.writeSessionFile(makeSession(id2, ownerA, "Two"));
    await files.listSessionRecords();
    files.resetSessionFilesCacheStats();

    // External atomic create -> only the 1 new file is parsed.
    await new Promise((r) => setTimeout(r, 15));
    const extPath = path.join(root, `${idExt}.json`);
    await fs.writeFile(`${extPath}.ext.tmp`, JSON.stringify(makeSession(idExt, ownerB, "External")), { mode: 0o600 });
    await fs.rename(`${extPath}.ext.tmp`, extPath);
    expect((await files.listSessionRecords()).map((r) => r.id)).toEqual([id1, id2, idExt]);
    expect(files.getSessionFilesCacheStats()).toMatchObject({ scans: 1, fileReads: 1 });

    // External atomic replace of id1 -> only id1 is re-read.
    await new Promise((r) => setTimeout(r, 15));
    const id1Path = path.join(root, `${id1}.json`);
    await fs.writeFile(`${id1Path}.ext.tmp`, JSON.stringify(makeSession(id1, ownerA, "One-External-Edit")), { mode: 0o600 });
    await fs.rename(`${id1Path}.ext.tmp`, id1Path);
    files.resetSessionFilesCacheStats();
    expect((await files.listSessionRecords()).find((r) => r.id === id1)?.title).toBe("One-External-Edit");
    expect(files.getSessionFilesCacheStats().fileReads).toBe(1);

    // External delete of idExt -> removed from cache.
    await new Promise((r) => setTimeout(r, 15));
    await fs.unlink(extPath);
    expect((await files.listSessionRecords()).map((r) => r.id)).toEqual([id1, id2]);
    expect(await files.readSessionFile(idExt)).toBeNull();
  });

  it("detects external in-place overwrites immediately on readSessionFile and after maxCleanAgeMs on sync", async () => {
    const id = "20261201_000030_eeee0001";
    const filePath = path.join(root, `${id}.json`);
    await fs.writeFile(filePath, JSON.stringify(makeSession(id, ownerA, "Before-InPlace")), { mode: 0o600 });

    const localCache = new SessionFilesCache(50);
    const readFromDisk = async (sessionId: string): Promise<AgentSession | null> => {
      const target = path.join(root, `${sessionId}.json`);
      const handle = await fs.open(target, "r").catch(() => null);
      if (!handle) return null;
      try {
        const st = await handle.stat();
        if (!st.isFile()) return null;
        const parsed = JSON.parse(await handle.readFile("utf8")) as AgentSession;
        localCache.recordRead(parsed, statMeta(st), localCache.currentEpoch());
        return parsed;
      } finally {
        await handle.close().catch(() => undefined);
      }
    };

    const t0 = 1_000_000;
    await localCache.sync(root, 16 * 1024 * 1024, readFromDisk, t0);
    expect(localCache.list(ownerA)[0]?.title).toBe("Before-InPlace");

    await new Promise((r) => setTimeout(r, 15));
    await fs.writeFile(filePath, JSON.stringify(makeSession(id, ownerA, "After-InPlace-Longer-Title")), { mode: 0o600 });
    expect((await files.readSessionFile(id))?.title).toBe("After-InPlace-Longer-Title");

    await localCache.sync(root, 16 * 1024 * 1024, readFromDisk, t0 + 10);
    expect(localCache.getStats().cacheHits).toBe(1);
    await localCache.sync(root, 16 * 1024 * 1024, readFromDisk, t0 + 100);
    expect(localCache.list(ownerA)[0]?.title).toBe("After-InPlace-Longer-Title");
  });

  it("coalesces concurrent syncs and never lets a stale read overwrite or evict a newer write", async () => {
    const idOld = "20261201_000040_ffff0001";
    const idNew = "20261201_000041_ffff0002";
    await files.writeSessionFile(makeSession(idOld, ownerA, "V1"));
    files.invalidateSessionFilesCache();

    const localCache = new SessionFilesCache();
    let releaseRead!: () => void;
    const readPaused = new Promise<void>((resolve) => { releaseRead = resolve; });
    let readStarted!: () => void;
    const started = new Promise<void>((resolve) => { readStarted = resolve; });

    const slowRead = async (id: string): Promise<AgentSession | null> => {
      const readEpoch = localCache.currentEpoch();
      const target = path.join(root, `${id}.json`);
      const handle = await fs.open(target, "r");
      let st;
      let parsed: AgentSession;
      try {
        st = await handle.stat();
        parsed = JSON.parse(await handle.readFile("utf8")) as AgentSession;
      } finally {
        await handle.close().catch(() => undefined);
      }
      readStarted();
      await readPaused;
      localCache.recordRead(parsed, statMeta(st), readEpoch);
      return parsed;
    };

    const p1 = localCache.sync(root, 16 * 1024 * 1024, slowRead);
    const p2 = localCache.sync(root, 16 * 1024 * 1024, slowRead);
    await started;

    const v2 = makeSession(idOld, ownerA, "V2-Newer");
    await localCache.writeAtomic(root, path.join(root, `${idOld}.json`), v2, JSON.stringify(v2));
    const fresh = makeSession(idNew, ownerA, "Fresh-During-Sync");
    await localCache.writeAtomic(root, path.join(root, `${idNew}.json`), fresh, JSON.stringify(fresh));

    releaseRead();
    await Promise.all([p1, p2]);
    expect(localCache.getStats().scans).toBe(1);
    const listed = localCache.list(ownerA);
    expect(listed.find((r) => r.id === idOld)?.title).toBe("V2-Newer");
    expect(listed.find((r) => r.id === idNew)?.title).toBe("Fresh-During-Sync");
  });

  it("evicts sessions with unsafe permissions or symlinks fail-closed", async () => {
    const id = "20261201_000050_11110001";
    await files.writeSessionFile(makeSession(id, ownerA, "Safe"));
    await files.listSessionRecords();
    await fs.chmod(path.join(root, `${id}.json`), 0o644);
    await expect(files.readSessionFile(id)).rejects.toThrow(/0600/);
    files.invalidateSessionFilesCache();
    expect(await files.listSessionRecords()).toEqual([]);
  });
});
