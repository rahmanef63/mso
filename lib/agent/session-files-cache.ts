import { randomUUID } from "node:crypto";
import { promises as fs, type Stats } from "node:fs";
import path from "node:path";
import { SESSION_ID } from "./session-paths";
import type { AgentSession } from "./session-types";

export type SessionFileStatMeta = { ino: number; mtimeMs: number; ctimeMs: number; size: number };
type CachedSessionEntry = { session: AgentSession; meta: SessionFileStatMeta; epoch: number };
export type SessionFilesCacheStats = {
  scans: number; fileReads: number; cacheHits: number;
  incrementalUpdates: number; cachedSessions: number; cachedOwners: number;
};

export const statMeta = (stat: Stats): SessionFileStatMeta => ({ ino: stat.ino, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, size: stat.size });
export const sameStatMeta = (a: SessionFileStatMeta, b: SessionFileStatMeta): boolean =>
  a.ino === b.ino && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs && a.size === b.size;
export const isSafeSessionStat = (stat: Stats, maxBytes: number): boolean =>
  stat.isFile() && !stat.isSymbolicLink() && stat.size > 0 && stat.size <= maxBytes &&
  (stat.mode & 0o077) === 0 && (typeof process.getuid !== "function" || stat.uid === process.getuid());

export class SessionFilesCache {
  private readonly byId = new Map<string, CachedSessionEntry>();
  private readonly byOwner = new Map<string, Set<string>>();
  private readonly deletedEpochs = new Map<string, number>();
  private readonly maxCleanAgeMs: number;
  private initialized = false; private needsDirSync = true;
  private rootIno = -1; private rootMtimeMs = -1; private rootCtimeMs = -1; private lastSyncAt = 0;
  private inFlightWrites = 0; private mutationEpoch = 0;
  private syncInFlight: Promise<void> | null = null;
  private stats = { scans: 0, fileReads: 0, cacheHits: 0, incrementalUpdates: 0 };

  constructor(maxCleanAgeMs = 30_000) { this.maxCleanAgeMs = Math.max(0, maxCleanAgeMs); }
  currentEpoch(): number { return this.mutationEpoch; }

  getCachedByStat(id: string, meta: SessionFileStatMeta): AgentSession | null {
    const entry = this.byId.get(id);
    if (!entry || !sameStatMeta(entry.meta, meta)) return null;
    this.stats.cacheHits += 1;
    return structuredClone(entry.session);
  }

  recordRead(session: AgentSession, meta: SessionFileStatMeta, readEpoch = this.mutationEpoch): void {
    this.stats.fileReads += 1;
    const existing = this.byId.get(session.id);
    if (existing && existing.epoch > readEpoch) return;
    if ((this.deletedEpochs.get(session.id) ?? 0) > readEpoch) return;
    this.upsert(session, meta, readEpoch);
  }

  async writeAtomic(root: string, file: string, normalized: AgentSession, body: string): Promise<void> {
    const tmp = `${file}.${randomUUID()}.tmp`;
    this.inFlightWrites += 1;
    try {
      let beforeDir = await fs.stat(root).catch(() => null);
      if (!beforeDir) {
        await fs.mkdir(root, { recursive: true, mode: 0o700 });
        await fs.chmod(root, 0o700).catch(() => undefined);
      } else if ((beforeDir.mode & 0o777) !== 0o700) {
        await fs.chmod(root, 0o700).catch(() => undefined);
        beforeDir = null;
      }
      await fs.writeFile(tmp, body, { encoding: "utf8", mode: 0o600, flag: "wx" });
      await fs.chmod(tmp, 0o600);
      await fs.rename(tmp, file);
      await fs.chmod(file, 0o600);
      const fileStat = await fs.lstat(file).catch(() => null);
      const afterDir = await fs.stat(root).catch(() => null);
      const epoch = ++this.mutationEpoch;
      if (fileStat?.isFile()) {
        this.deletedEpochs.delete(normalized.id);
        this.upsert(normalized, statMeta(fileStat), epoch);
        this.stats.incrementalUpdates += 1;
      } else { this.remove(normalized.id, epoch); this.needsDirSync = true; }
      this.advanceRootStat(beforeDir, afterDir);
    } catch (error) {
      if (this.initialized) this.needsDirSync = true;
      await fs.unlink(tmp).catch(() => undefined);
      throw error;
    } finally { this.inFlightWrites = Math.max(0, this.inFlightWrites - 1); }
  }

  async deleteAtomic(root: string, id: string, file: string): Promise<boolean> {
    this.inFlightWrites += 1;
    try {
      const beforeDir = await fs.stat(root).catch(() => null);
      await fs.unlink(file);
      const afterDir = await fs.stat(root).catch(() => null);
      this.remove(id, ++this.mutationEpoch);
      this.stats.incrementalUpdates += 1;
      this.advanceRootStat(beforeDir, afterDir);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        this.remove(id, ++this.mutationEpoch);
        return false;
      }
      if (this.initialized) this.needsDirSync = true;
      throw error;
    } finally { this.inFlightWrites = Math.max(0, this.inFlightWrites - 1); }
  }

  remove(id: string, epoch?: number): void {
    if (epoch !== undefined) this.deletedEpochs.set(id, epoch);
    const prev = this.byId.get(id);
    if (!prev) return;
    this.byId.delete(id);
    const ownerSet = this.byOwner.get(prev.session.principalHash);
    if (ownerSet) {
      ownerSet.delete(id);
      if (ownerSet.size === 0) this.byOwner.delete(prev.session.principalHash);
    }
  }

  clear(): void {
    this.byId.clear(); this.byOwner.clear(); this.deletedEpochs.clear();
    this.initialized = false; this.needsDirSync = true;
    this.rootIno = -1; this.rootMtimeMs = -1; this.rootCtimeMs = -1; this.lastSyncAt = 0;
    this.mutationEpoch += 1;
  }
  resetStats(): void { this.stats = { scans: 0, fileReads: 0, cacheHits: 0, incrementalUpdates: 0 }; }
  getStats(): SessionFilesCacheStats { return { ...this.stats, cachedSessions: this.byId.size, cachedOwners: this.byOwner.size }; }

  async sync(root: string, maxBytes: number, readAndCache: (id: string) => Promise<AgentSession | null>, now = Date.now()): Promise<void> {
    if (this.syncInFlight) { await this.syncInFlight; return; }
    const run = this.runSync(root, maxBytes, readAndCache, now);
    this.syncInFlight = run;
    try { await run; } finally { if (this.syncInFlight === run) this.syncInFlight = null; }
  }

  private async runSync(root: string, maxBytes: number, readAndCache: (id: string) => Promise<AgentSession | null>, now: number): Promise<void> {
    let dirStat: Stats;
    try { dirStat = await fs.stat(root); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") { this.clear(); return; }
      throw error;
    }
    if (this.initialized && !this.needsDirSync && this.inFlightWrites === 0 &&
      dirStat.ino === this.rootIno && dirStat.mtimeMs === this.rootMtimeMs && dirStat.ctimeMs === this.rootCtimeMs &&
      this.maxCleanAgeMs > 0 && now - this.lastSyncAt < this.maxCleanAgeMs) {
      this.stats.cacheHits += 1;
      return;
    }
    const syncEpoch = this.mutationEpoch;
    this.stats.scans += 1;
    let names: string[];
    try { names = await fs.readdir(root); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") { this.clear(); return; }
      throw error;
    }
    const ids = names.filter((n) => n.endsWith(".json") && SESSION_ID.test(n.slice(0, -5))).map((n) => n.slice(0, -5)).sort();
    const present = new Set(ids);
    for (const [cachedId, entry] of [...this.byId.entries()]) {
      if (!present.has(cachedId) && entry.epoch <= syncEpoch) this.remove(cachedId);
    }
    for (const [deletedId, epoch] of [...this.deletedEpochs.entries()]) {
      if (epoch <= syncEpoch && !present.has(deletedId)) this.deletedEpochs.delete(deletedId);
    }
    for (let start = 0; start < ids.length; start += 32) {
      await Promise.all(ids.slice(start, start + 32).map(async (id) => {
        const cached = this.byId.get(id);
        if (cached) {
          const st = await fs.lstat(path.join(root, `${id}.json`)).catch(() => null);
          if (st && isSafeSessionStat(st, maxBytes) && sameStatMeta(cached.meta, statMeta(st))) return;
        }
        const loaded = await readAndCache(id).catch(() => null);
        if (!loaded && (this.byId.get(id)?.epoch ?? 0) <= syncEpoch) this.remove(id);
      }));
    }
    if (this.inFlightWrites === 0 && this.mutationEpoch === syncEpoch) {
      const after = await fs.stat(root).catch(() => null);
      if (after && after.ino === dirStat.ino && after.mtimeMs === dirStat.mtimeMs && after.ctimeMs === dirStat.ctimeMs) {
        this.initialized = true; this.needsDirSync = false;
        this.rootIno = after.ino; this.rootMtimeMs = after.mtimeMs; this.rootCtimeMs = after.ctimeMs; this.lastSyncAt = now;
        return;
      }
    }
    this.initialized = true; this.needsDirSync = true;
  }

  list(ownerHash?: string): AgentSession[] {
    const keys = ownerHash !== undefined ? [...(this.byOwner.get(ownerHash) ?? [])] : [...this.byId.keys()];
    keys.sort();
    const out: AgentSession[] = [];
    for (const id of keys) {
      const entry = this.byId.get(id);
      if (entry) out.push(structuredClone(entry.session));
    }
    return out;
  }

  private upsert(session: AgentSession, meta: SessionFileStatMeta, epoch: number): void {
    const prev = this.byId.get(session.id);
    if (prev && prev.session.principalHash !== session.principalHash) {
      const oldSet = this.byOwner.get(prev.session.principalHash);
      if (oldSet) {
        oldSet.delete(session.id);
        if (oldSet.size === 0) this.byOwner.delete(prev.session.principalHash);
      }
    }
    this.byId.set(session.id, { session: structuredClone(session), meta, epoch });
    let ownerSet = this.byOwner.get(session.principalHash);
    if (!ownerSet) { ownerSet = new Set(); this.byOwner.set(session.principalHash, ownerSet); }
    ownerSet.add(session.id);
  }

  private advanceRootStat(beforeDir: Stats | null, afterDir: Stats | null): void {
    if (!this.initialized) return;
    if (!this.needsDirSync && this.inFlightWrites === 1 && beforeDir && afterDir &&
      beforeDir.ino === this.rootIno && afterDir.ino === this.rootIno &&
      beforeDir.mtimeMs === this.rootMtimeMs && beforeDir.ctimeMs === this.rootCtimeMs) {
      this.rootMtimeMs = afterDir.mtimeMs;
      this.rootCtimeMs = afterDir.ctimeMs;
    } else {
      this.needsDirSync = true;
    }
  }
}
