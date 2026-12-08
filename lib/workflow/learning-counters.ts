import { randomUUID } from "node:crypto";
import { constants as fsConstants, promises as fs, type Stats } from "node:fs";
import path from "node:path";
import { normalizeQuality } from "./quality";
import { loadWorkflowStore, persistWorkflowStore, workflowStorePath } from "./storage";
import type { LearnedRecipe, WorkflowQuality, WorkflowStoreState } from "./types";

export type RecipeCounterEntry = {
  attempts?: number; successes?: number; failures?: number;
  averageDurationMs?: number; fastestDurationMs?: number; lastDurationMs?: number;
  averageWallDurationMs?: number; lastWallDurationMs?: number;
  quality?: WorkflowQuality; lastQuality?: WorkflowQuality; qualityVersion?: 1;
  updatedAt?: string; recommendationCount?: number; routeMatchCount?: number; routeDivergenceCount?: number;
  lastRecommendedAt?: string; lastRouteMatchedAt?: string; lastRouteDivergedAt?: string; lastReuseScore?: number;
};

type BaseSignature = { ino: number; size: number; mtimeMs: number };
type CounterSidecarFile = { version: 1; base: BaseSignature; counters: Record<string, RecipeCounterEntry> };

const MAX_SIDECAR_BYTES = 2 * 1024 * 1024;
const hydratedStores = new WeakSet<WorkflowStoreState>();
const hydrateInFlight = new WeakMap<WorkflowStoreState, Promise<WorkflowStoreState>>();
const storeCounters = new WeakMap<WorkflowStoreState, Record<string, RecipeCounterEntry>>();
let counterWriteChain: Promise<unknown> = Promise.resolve();

export function recipeCounterStorePath(basePath = workflowStorePath()): string {
  return `${basePath}.counters.json`;
}

const sigOf = (stat: Stats): BaseSignature => ({ ino: stat.ino, size: stat.size, mtimeMs: stat.mtimeMs });
const sameSig = (a: BaseSignature, b: BaseSignature): boolean =>
  a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs;

function nonNegInt(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.round(v)) : undefined;
}
function isoStr(v: unknown): string | undefined {
  return typeof v === "string" && Number.isFinite(Date.parse(v)) ? v.slice(0, 48) : undefined;
}

export function extractRecipeCounters(recipe: LearnedRecipe): RecipeCounterEntry {
  return {
    attempts: recipe.attempts,
    successes: recipe.successes,
    failures: recipe.failures,
    averageDurationMs: recipe.averageDurationMs,
    ...(recipe.fastestDurationMs != null ? { fastestDurationMs: recipe.fastestDurationMs } : {}),
    lastDurationMs: recipe.lastDurationMs,
    averageWallDurationMs: recipe.averageWallDurationMs,
    lastWallDurationMs: recipe.lastWallDurationMs,
    quality: recipe.quality,
    lastQuality: recipe.lastQuality,
    ...(recipe.qualityVersion === 1 ? { qualityVersion: 1 as const } : {}),
    updatedAt: recipe.updatedAt,
    ...(recipe.recommendationCount != null ? { recommendationCount: recipe.recommendationCount } : {}),
    ...(recipe.routeMatchCount != null ? { routeMatchCount: recipe.routeMatchCount } : {}),
    ...(recipe.routeDivergenceCount != null ? { routeDivergenceCount: recipe.routeDivergenceCount } : {}),
    ...(recipe.lastRecommendedAt ? { lastRecommendedAt: recipe.lastRecommendedAt } : {}),
    ...(recipe.lastRouteMatchedAt ? { lastRouteMatchedAt: recipe.lastRouteMatchedAt } : {}),
    ...(recipe.lastRouteDivergedAt ? { lastRouteDivergedAt: recipe.lastRouteDivergedAt } : {}),
    ...(recipe.lastReuseScore != null ? { lastReuseScore: recipe.lastReuseScore } : {}),
  };
}

function mergeCounterEntry(recipe: LearnedRecipe, raw: unknown): RecipeCounterEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as Partial<RecipeCounterEntry>;
  const attempts = nonNegInt(c.attempts); if (attempts !== undefined) recipe.attempts = attempts;
  const successes = nonNegInt(c.successes); if (successes !== undefined) recipe.successes = successes;
  const failures = nonNegInt(c.failures); if (failures !== undefined) recipe.failures = failures;
  const avgDur = nonNegInt(c.averageDurationMs); if (avgDur !== undefined) recipe.averageDurationMs = avgDur;
  const fastDur = nonNegInt(c.fastestDurationMs); if (fastDur !== undefined) recipe.fastestDurationMs = fastDur;
  const lastDur = nonNegInt(c.lastDurationMs); if (lastDur !== undefined) recipe.lastDurationMs = lastDur;
  const avgWall = nonNegInt(c.averageWallDurationMs); if (avgWall !== undefined) recipe.averageWallDurationMs = avgWall;
  const lastWall = nonNegInt(c.lastWallDurationMs); if (lastWall !== undefined) recipe.lastWallDurationMs = lastWall;
  if (c.quality) recipe.quality = normalizeQuality(c.quality);
  if (c.lastQuality) recipe.lastQuality = normalizeQuality(c.lastQuality);
  if (c.qualityVersion === 1) recipe.qualityVersion = 1;
  const updatedAt = isoStr(c.updatedAt); if (updatedAt) recipe.updatedAt = updatedAt;
  const recCount = nonNegInt(c.recommendationCount); if (recCount !== undefined) recipe.recommendationCount = recCount;
  const matchCount = nonNegInt(c.routeMatchCount); if (matchCount !== undefined) recipe.routeMatchCount = matchCount;
  const divCount = nonNegInt(c.routeDivergenceCount); if (divCount !== undefined) recipe.routeDivergenceCount = divCount;
  const lastRec = isoStr(c.lastRecommendedAt); if (lastRec) recipe.lastRecommendedAt = lastRec;
  const lastMatch = isoStr(c.lastRouteMatchedAt); if (lastMatch) recipe.lastRouteMatchedAt = lastMatch;
  const lastDiv = isoStr(c.lastRouteDivergedAt); if (lastDiv) recipe.lastRouteDivergedAt = lastDiv;
  if (typeof c.lastReuseScore === "number" && Number.isFinite(c.lastReuseScore)) {
    recipe.lastReuseScore = Math.max(0, Math.min(1, c.lastReuseScore));
  }
  return extractRecipeCounters(recipe);
}

async function readSidecar(sidecarPath: string): Promise<CounterSidecarFile | null> {
  let handle: Awaited<ReturnType<typeof fs.open>> | null = null;
  try {
    handle = await fs.open(sidecarPath, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_SIDECAR_BYTES) return null;
    if ((stat.mode & 0o077) !== 0) return null;
    if (typeof process.getuid === "function" && stat.uid !== process.getuid()) return null;
    const parsed = JSON.parse(await handle.readFile("utf8")) as Partial<CounterSidecarFile>;
    if (parsed?.version !== 1 || !parsed.base || !parsed.counters || typeof parsed.counters !== "object") return null;
    return parsed as CounterSidecarFile;
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

export async function loadHydratedWorkflowStore(): Promise<WorkflowStoreState> {
  const store = await loadWorkflowStore();
  if (hydratedStores.has(store)) return store;
  const pending = hydrateInFlight.get(store);
  if (pending) return pending;
  const run = (async () => {
    const basePath = workflowStorePath();
    const baseStat = await fs.stat(basePath).catch(() => null);
    if (!baseStat?.isFile()) { hydratedStores.add(store); return store; }
    const sidecar = await readSidecar(recipeCounterStorePath(basePath));
    if (sidecar && sameSig(sidecar.base, sigOf(baseStat))) {
      const merged: Record<string, RecipeCounterEntry> = {};
      for (const [id, entry] of Object.entries(sidecar.counters)) {
        const recipe = store.recipes[id];
        if (!recipe) continue;
        const applied = mergeCounterEntry(recipe, entry);
        if (applied) merged[id] = applied;
      }
      if (Object.keys(merged).length) storeCounters.set(store, merged);
    }
    hydratedStores.add(store);
    return store;
  })();
  hydrateInFlight.set(store, run);
  try { return await run; } finally { if (hydrateInFlight.get(store) === run) hydrateInFlight.delete(store); }
}

export async function persistRecipeCounters(store: WorkflowStoreState, recipeIds: string[]): Promise<boolean> {
  const basePath = workflowStorePath();
  const sidecarPath = recipeCounterStorePath(basePath);
  const updates: Record<string, RecipeCounterEntry> = {};
  for (const id of recipeIds) {
    const recipe = store.recipes[id];
    if (recipe) updates[id] = extractRecipeCounters(recipe);
  }
  const run = counterWriteChain.then(async (): Promise<boolean> => {
    const baseStat = await fs.stat(basePath).catch(() => null);
    if (!baseStat?.isFile()) return false;
    const counters = { ...(storeCounters.get(store) ?? {}), ...updates };
    storeCounters.set(store, counters);
    const payload = JSON.stringify({ version: 1, base: sigOf(baseStat), counters });
    await fs.mkdir(path.dirname(sidecarPath), { recursive: true, mode: 0o700 });
    const tmp = `${sidecarPath}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(tmp, payload, { encoding: "utf8", mode: 0o600, flag: "wx" });
      await fs.rename(tmp, sidecarPath);
    } finally {
      await fs.unlink(tmp).catch(() => undefined);
    }
    return true;
  });
  counterWriteChain = run.catch(() => undefined);
  return run;
}

export async function clearRecipeCounters(store?: WorkflowStoreState): Promise<void> {
  const sidecarPath = recipeCounterStorePath();
  const run = counterWriteChain.then(async () => {
    if (store) storeCounters.delete(store);
    await fs.unlink(sidecarPath).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
  });
  counterWriteChain = run.catch(() => undefined);
  await run;
}

export function isCounterOnlyRecipeUpdate(existing: LearnedRecipe | undefined, next: LearnedRecipe, hadEviction: boolean): boolean {
  if (!existing || hadEviction) return false;
  if (existing.actor !== next.actor || existing.intent !== next.intent) return false;
  if (existing.embeddingVersion !== next.embeddingVersion || existing.normalizedIntent !== next.normalizedIntent) return false;
  if (existing.summary !== next.summary || existing.scope !== next.scope || existing.project !== next.project) return false;
  if (JSON.stringify(existing.intentAliases ?? []) !== JSON.stringify(next.intentAliases ?? [])) return false;
  if (JSON.stringify(existing.bestSteps) !== JSON.stringify(next.bestSteps)) return false;
  if (JSON.stringify(existing.candidatePool ?? null) !== JSON.stringify(next.candidatePool ?? null)) return false;
  if (next.lastSteps.some((step) => step.provenance) && JSON.stringify(existing.lastSteps) !== JSON.stringify(next.lastSteps)) return false;
  return true;
}

export async function persistFinishedWorkflow(
  store: WorkflowStoreState,
  existing: LearnedRecipe | undefined,
  recipe: LearnedRecipe,
  hadEviction: boolean,
  recommendedRecipeId?: string,
): Promise<void> {
  if (!isCounterOnlyRecipeUpdate(existing, recipe, hadEviction)) {
    await persistWorkflowStore(store);
    await clearRecipeCounters(store);
    return;
  }
  const baseBefore = await fs.stat(workflowStorePath()).catch(() => null);
  await persistWorkflowStore(store, true);
  const baseAfter = await fs.stat(workflowStorePath()).catch(() => null);
  const updatedIds = recommendedRecipeId && store.recipes[recommendedRecipeId] && recommendedRecipeId !== recipe.id
    ? [recipe.id, recommendedRecipeId]
    : [recipe.id];
  const baseUnchanged = Boolean(baseBefore && baseAfter && sameSig(sigOf(baseBefore), sigOf(baseAfter)));
  if (!baseUnchanged) {
    await clearRecipeCounters(store);
    return;
  }
  if (!(await persistRecipeCounters(store, updatedIds))) {
    await persistWorkflowStore(store);
    await clearRecipeCounters(store);
  }
}
