import { promises as fs, type Stats } from "node:fs";
import path from "node:path";
import type { WorkflowGraph, WorkflowGraphNode } from "@/lib/contracts/workflow-graph";

export type CachedGraphStore = { version: 2; owner: string; principal: string; graphs: WorkflowGraph[] };
export type WorkflowGraphTriggerSource = { owner: string; principal: string; graph: WorkflowGraph };
export type WebhookTriggerMatch = WorkflowGraphTriggerSource & { node: WorkflowGraphNode };
export type GraphStoreCacheStats = { parseCount: number; cacheHits: number; rootReaddirs: number; cachedOwners: number };

type FileMeta = { ino: number; mtimeMs: number; ctimeMs: number; size: number };
type OwnerCacheEntry = { store: CachedGraphStore; meta: FileMeta; triggers: WorkflowGraphTriggerSource[] };
type RootDirEntry = { ino: number; mtimeMs: number; ctimeMs: number; owners: string[] };

const OWNER_RE = /^[a-f0-9]{64}$/;
const metaOf = (stat: Stats): FileMeta => ({ ino: stat.ino, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, size: stat.size });
const sameMeta = (a: FileMeta, b: FileMeta): boolean =>
  a.ino === b.ino && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs && a.size === b.size;
const isSafeFileStat = (stat: Stats, maxBytes: number): boolean =>
  stat.isFile() && !stat.isSymbolicLink() && stat.size > 0 && stat.size <= maxBytes &&
  (stat.mode & 0o077) === 0 && (typeof process.getuid !== "function" || stat.uid === process.getuid());

function extractTriggers(store: CachedGraphStore): WorkflowGraphTriggerSource[] {
  if (!store.principal) return [];
  const out: WorkflowGraphTriggerSource[] = [];
  for (const graph of store.graphs) {
    if (graph.status === "active" &&
      graph.nodes.some((n) => n.type === "schedule" || n.type === "webhook" || n.type === "channel_trigger")) {
      out.push({ owner: store.owner, principal: store.principal, graph });
    }
  }
  return out;
}

export class WorkflowGraphStoreCache {
  private readonly owners = new Map<string, OwnerCacheEntry>();
  private readonly roots = new Map<string, RootDirEntry>();
  private readonly webhookIndex = new Map<string, WebhookTriggerMatch>();
  private readonly scheduleIndex = new Map<string, WorkflowGraphTriggerSource[]>();
  private stats = { parseCount: 0, cacheHits: 0, rootReaddirs: 0 };

  private key(rootDir: string, owner: string): string { return `${rootDir}\0${owner}`; }

  async readStore(
    rootDir: string,
    owner: string,
    principal: string,
    target: string,
    maxBytes: number,
    parseFromDisk: () => Promise<CachedGraphStore>,
  ): Promise<CachedGraphStore> {
    const cacheKey = this.key(rootDir, owner);
    let st: Stats | null = null;
    try { st = await fs.lstat(target); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        this.owners.delete(cacheKey);
        return { version: 2, owner, principal, graphs: [] };
      }
    }
    if (st && isSafeFileStat(st, maxBytes)) {
      const cached = this.owners.get(cacheKey);
      if (cached && sameMeta(cached.meta, metaOf(st))) {
        this.stats.cacheHits += 1;
        return structuredClone({ ...cached.store, principal: cached.store.principal || principal });
      }
    }
    let parsed: CachedGraphStore;
    try {
      parsed = await parseFromDisk();
    } catch (error) {
      if (this.owners.delete(cacheKey)) this.rebuildTriggerIndexes(rootDir);
      throw error;
    }
    this.stats.parseCount += 1;
    const afterStat = await fs.lstat(target).catch(() => null);
    // A writer can replace the file after the parse. Cache only when the identity seen before and
    // after is the same, otherwise the old content would be served as the new file.
    if (st && afterStat && isSafeFileStat(afterStat, maxBytes) && sameMeta(metaOf(st), metaOf(afterStat))) {
      this.owners.set(cacheKey, { store: structuredClone(parsed), meta: metaOf(afterStat), triggers: extractTriggers(parsed) });
    } else {
      this.owners.delete(cacheKey);
    }
    return structuredClone(parsed);
  }

  async recordWrite(rootDir: string, store: CachedGraphStore, target: string, maxBytes: number): Promise<void> {
    const cacheKey = this.key(rootDir, store.owner);
    const st = await fs.lstat(target).catch(() => null);
    if (st && isSafeFileStat(st, maxBytes)) {
      const copy = structuredClone(store);
      this.owners.set(cacheKey, { store: copy, meta: metaOf(st), triggers: extractTriggers(copy) });
    } else {
      this.owners.delete(cacheKey);
    }
    const rootEntry = this.roots.get(rootDir);
    if (rootEntry && !rootEntry.owners.includes(store.owner)) {
      // Force one cheap readdir on the next trigger scan so we discover both this new
      // owner and any external owner directories created around the same write.
      this.roots.delete(rootDir);
    }
    this.rebuildTriggerIndexes(rootDir);
  }

  async listTriggerSources(
    rootDir: string,
    maxBytes: number,
    readOwner: (owner: string) => Promise<CachedGraphStore>,
  ): Promise<WorkflowGraphTriggerSource[]> {
    let rootStat: Stats;
    try { rootStat = await fs.stat(rootDir); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") { this.clearRoot(rootDir); return []; }
      throw error;
    }
    let ownerIds: string[];
    const cachedRoot = this.roots.get(rootDir);
    if (cachedRoot && cachedRoot.ino === rootStat.ino && cachedRoot.mtimeMs === rootStat.mtimeMs && cachedRoot.ctimeMs === rootStat.ctimeMs) {
      ownerIds = cachedRoot.owners;
    } else {
      this.stats.rootReaddirs += 1;
      let entries: string[];
      try { entries = await fs.readdir(rootDir); } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") { this.clearRoot(rootDir); return []; }
        throw error;
      }
      ownerIds = entries.filter((value) => OWNER_RE.test(value)).slice(0, 4096);
      const present = new Set(ownerIds);
      for (const key of [...this.owners.keys()]) {
        if (key.startsWith(`${rootDir}\0`) && !present.has(key.slice(rootDir.length + 1))) this.owners.delete(key);
      }
      this.roots.set(rootDir, { ino: rootStat.ino, mtimeMs: rootStat.mtimeMs, ctimeMs: rootStat.ctimeMs, owners: ownerIds });
    }
    const out: WorkflowGraphTriggerSource[] = [];
    for (let start = 0; start < ownerIds.length; start += 32) {
      const rows = await Promise.all(ownerIds.slice(start, start + 32).map(async (owner) => {
        const cacheKey = this.key(rootDir, owner);
        const st = await fs.lstat(path.join(rootDir, owner, "graphs.json")).catch(() => null);
        if (!st) { this.owners.delete(cacheKey); return [] as WorkflowGraphTriggerSource[]; }
        const cached = this.owners.get(cacheKey);
        if (cached && isSafeFileStat(st, maxBytes) && sameMeta(cached.meta, metaOf(st))) {
          this.stats.cacheHits += 1;
          return cached.triggers;
        }
        const store = await readOwner(owner).catch(() => null);
        return store ? extractTriggers(store) : [];
      }));
      for (const group of rows) for (const item of group) out.push(structuredClone(item));
    }
    this.rebuildTriggerIndexes(rootDir);
    return out;
  }

  private rebuildTriggerIndexes(rootDir: string): void {
    const prefix = `${rootDir}\0`;
    for (const key of [...this.webhookIndex.keys()]) if (key.startsWith(prefix)) this.webhookIndex.delete(key);
    const schedules: WorkflowGraphTriggerSource[] = [];
    for (const [key, entry] of this.owners.entries()) {
      if (!key.startsWith(prefix)) continue;
      for (const source of entry.triggers) {
        if (source.graph.nodes.some((n) => n.type === "schedule" && !n.disabled)) schedules.push(source);
        for (const node of source.graph.nodes) {
          if (node.type === "webhook" && !node.disabled) {
            this.webhookIndex.set(`${prefix}${source.graph.id}:${node.id}`, { ...source, node });
          }
        }
      }
    }
    this.scheduleIndex.set(rootDir, schedules);
  }

  getIndexedWebhook(rootDir: string, graphId: string, nodeId: string): WebhookTriggerMatch | null {
    const hit = this.webhookIndex.get(`${rootDir}\0${graphId}:${nodeId}`);
    return hit ? structuredClone(hit) : null;
  }

  getIndexedSchedules(rootDir: string): WorkflowGraphTriggerSource[] {
    return (this.scheduleIndex.get(rootDir) ?? []).map((item) => structuredClone(item));
  }

  clearRoot(rootDir: string): void {
    this.roots.delete(rootDir);
    this.scheduleIndex.delete(rootDir);
    const prefix = `${rootDir}\0`;
    for (const key of [...this.owners.keys()]) if (key.startsWith(prefix)) this.owners.delete(key);
    for (const key of [...this.webhookIndex.keys()]) if (key.startsWith(prefix)) this.webhookIndex.delete(key);
  }

  reset(): void {
    this.owners.clear(); this.roots.clear(); this.webhookIndex.clear(); this.scheduleIndex.clear();
    this.stats = { parseCount: 0, cacheHits: 0, rootReaddirs: 0 };
  }

  getStats(): GraphStoreCacheStats { return { ...this.stats, cachedOwners: this.owners.size }; }
}
