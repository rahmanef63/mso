import { afterEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { startWorkflow, recordWorkflowStep } from "./lifecycle";
import { finishWorkflow, listLearnedRecipes, markRecipeRecommended, recipeCounterStorePath } from "./learning";
import { isCounterOnlyRecipeUpdate, loadHydratedWorkflowStore } from "./learning-counters";
import { resetWorkflowStoreCache } from "./storage";

let root = "";

afterEach(async () => {
  resetWorkflowStoreCache();
  vi.unstubAllEnvs();
  if (root) {
    await fs.rm(root, { recursive: true, force: true });
    root = "";
  }
});

async function setupStore(): Promise<string> {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "mso-learning-counters-"));
  const basePath = path.join(root, "skill-memory.json");
  vi.stubEnv("OS_SKILL_MEMORY_STORE", basePath);
  resetWorkflowStoreCache();
  return basePath;
}

function step(id: string, durationMs: number) {
  return { id, tool: "sys_stats", state: "completed" as const, durationMs, ts: new Date().toISOString() };
}

// One handle for stat + bytes: a separate stat/read pair is a real TOCTOU shape
// (CodeQL js/file-system-race) even in a test that only compares mtime and content.
async function statAndRead(file: string): Promise<{ stat: Awaited<ReturnType<typeof fs.stat>>; raw: string }> {
  const handle = await fs.open(file, "r");
  try {
    const stat = await handle.stat();
    const raw = await handle.readFile("utf8");
    return { stat, raw };
  } finally {
    await handle.close().catch(() => undefined);
  }
}

describe("workflow learning hot counters sidecar [PM3]", () => {
  it("persists markRecipeRecommended into lightweight sidecar without rewriting skill-memory.json", async () => {
    const basePath = await setupStore();
    const started = await startWorkflow({ actor: "agent-a", scope: "write", intent: "deploy staging", project: "app" });
    await recordWorkflowStep("agent-a", started.workflow.id, step("s1", 40));
    const finished = await finishWorkflow({
      actor: "agent-a",
      workflowId: started.workflow.id,
      summary: "deployed staging cleanly",
      success: true,
    });

    const before = await statAndRead(basePath);
    const baseStatBefore = before.stat;
    const baseRawBefore = before.raw;

    // Mark recommended 3 times -> base file must NOT be rewritten.
    await new Promise((r) => setTimeout(r, 15));
    await markRecipeRecommended(finished.recipe.id, { actor: "agent-a", scope: "write" });
    await markRecipeRecommended(finished.recipe.id, { actor: "agent-a", scope: "write" });
    await markRecipeRecommended(finished.recipe.id, { actor: "agent-a", scope: "write" });

    const after = await statAndRead(basePath);
    expect(after.stat.ino).toBe(baseStatBefore.ino);
    expect(after.stat.mtimeMs).toBe(baseStatBefore.mtimeMs);
    expect(after.raw).toBe(baseRawBefore);

    const sidecarPath = recipeCounterStorePath(basePath);
    const sidecarStat = await fs.stat(sidecarPath);
    expect(sidecarStat.mode & 0o777).toBe(0o600);

    // Cold restart hydrates the counters from the sidecar.
    resetWorkflowStoreCache();
    const recipes = await listLearnedRecipes({ actor: "agent-a", scope: "write" });
    expect(recipes).toHaveLength(1);
    expect(recipes[0]!.recommendationCount).toBe(3);
    expect(recipes[0]!.lastRecommendedAt).toBeTruthy();
  });

  it("avoids rewriting skill-memory.json on counter-only finishWorkflow updates and hydrates across restart", async () => {
    const basePath = await setupStore();
    const run1 = await startWorkflow({ actor: "agent-b", scope: "write", intent: "run unit checks", project: "mso" });
    await recordWorkflowStep("agent-b", run1.workflow.id, step("s1", 25));
    const f1 = await finishWorkflow({ actor: "agent-b", workflowId: run1.workflow.id, summary: "all green", success: true });

    const before = await statAndRead(basePath);
    const baseStatBefore = before.stat;
    const baseRawBefore = before.raw;

    // Second identical run (same intent, summary, steps, slower or equal duration so bestSteps unchanged).
    await new Promise((r) => setTimeout(r, 15));
    const run2 = await startWorkflow({
      actor: "agent-b",
      scope: "write",
      intent: "run unit checks",
      project: "mso",
      orchestration: {
        risk: "low",
        complexity: "light",
        contention: "none",
        memoryRelevance: "low",
        isolation: "direct",
        verification: "targeted",
        reasons: [],
        sharedResourceWarnings: [],
        changedPaths: [],
        affectedPaths: [],
        reservedResources: [],
        overlappingPaths: [],
        overlappingResources: [],
        activeProjectWorkflows: 0,
        conflictingWorkflowCount: 0,
        memoryHits: 0,
        contextEstimateTokens: 0,
        cleanupState: "not-required",
        createdAt: new Date().toISOString(),
        recipeUsed: f1.recipe.id,
      },
    });
    await recordWorkflowStep("agent-b", run2.workflow.id, step("s2", 35));
    const f2 = await finishWorkflow({ actor: "agent-b", workflowId: run2.workflow.id, summary: "all green", success: true });

    expect(f2.recipe.attempts).toBe(2);
    expect(f2.recipe.successes).toBe(2);
    expect(f2.recipe.routeMatchCount).toBe(1);

    // Base skill-memory.json was NOT rewritten!
    const after = await statAndRead(basePath);
    expect(after.stat.ino).toBe(baseStatBefore.ino);
    expect(after.stat.mtimeMs).toBe(baseStatBefore.mtimeMs);
    expect(after.raw).toBe(baseRawBefore);

    // Sidecar exists and survives cold restart.
    resetWorkflowStoreCache();
    const hydrated = await listLearnedRecipes({ actor: "agent-b", scope: "write" });
    expect(hydrated[0]!.attempts).toBe(2);
    expect(hydrated[0]!.successes).toBe(2);
    expect(hydrated[0]!.routeMatchCount).toBe(1);
    expect(hydrated[0]!.lastReuseScore).toBe(1);

    // Structural change (new summary) rewrites base file and clears sidecar.
    await new Promise((r) => setTimeout(r, 15));
    const run3 = await startWorkflow({ actor: "agent-b", scope: "write", intent: "run unit checks", project: "mso" });
    await recordWorkflowStep("agent-b", run3.workflow.id, step("s3", 30));
    await finishWorkflow({ actor: "agent-b", workflowId: run3.workflow.id, summary: "different structural summary", success: true });

    const baseStatRewritten = await fs.stat(basePath);
    expect(baseStatRewritten.mtimeMs !== baseStatBefore.mtimeMs || baseStatRewritten.ino !== baseStatBefore.ino).toBe(true);
    await expect(fs.stat(recipeCounterStorePath(basePath))).rejects.toThrow();

    resetWorkflowStoreCache();
    const afterFull = await listLearnedRecipes({ actor: "agent-b", scope: "write" });
    expect(afterFull[0]!.attempts).toBe(3);
    expect(afterFull[0]!.summary).toBe("different structural summary");
  });

  it("serializes concurrent cold-start hydration so all callers observe hydrated counters", async () => {
    const basePath = await setupStore();
    const run = await startWorkflow({ actor: "agent-c", scope: "write", intent: "check health", project: "mso" });
    await recordWorkflowStep("agent-c", run.workflow.id, step("s1", 20));
    const finished = await finishWorkflow({ actor: "agent-c", workflowId: run.workflow.id, summary: "ok", success: true });
    await markRecipeRecommended(finished.recipe.id, { actor: "agent-c", scope: "write" });
    await markRecipeRecommended(finished.recipe.id, { actor: "agent-c", scope: "write" });

    resetWorkflowStoreCache();
    const [s1, s2, s3] = await Promise.all([
      loadHydratedWorkflowStore(),
      loadHydratedWorkflowStore(),
      loadHydratedWorkflowStore(),
    ]);
    expect(s1.recipes[finished.recipe.id]?.recommendationCount).toBe(2);
    expect(s2.recipes[finished.recipe.id]?.recommendationCount).toBe(2);
    expect(s3.recipes[finished.recipe.id]?.recommendationCount).toBe(2);
    expect(basePath).toContain("skill-memory.json");
  });

  it("ignores stale, corrupted, symlinked, or world-readable counter sidecars fail-closed", async () => {
    const basePath = await setupStore();
    const run = await startWorkflow({ actor: "agent-d", scope: "write", intent: "verify safety", project: "mso" });
    await recordWorkflowStep("agent-d", run.workflow.id, step("s1", 20));
    const finished = await finishWorkflow({ actor: "agent-d", workflowId: run.workflow.id, summary: "ok", success: true });
    await markRecipeRecommended(finished.recipe.id, { actor: "agent-d", scope: "write" });

    const sidecarPath = recipeCounterStorePath(basePath);

    // Broad permissions (0o644) -> ignored fail-closed.
    await fs.chmod(sidecarPath, 0o644);
    resetWorkflowStoreCache();
    expect((await listLearnedRecipes({ actor: "agent-d", scope: "write" }))[0]!.recommendationCount).toBeUndefined();

    // Restore 0o600 -> hydrated again.
    await fs.chmod(sidecarPath, 0o600);
    resetWorkflowStoreCache();
    expect((await listLearnedRecipes({ actor: "agent-d", scope: "write" }))[0]!.recommendationCount).toBe(1);

    // Replace base file (different mtime/size) -> stale sidecar base signature does not match and is ignored.
    await new Promise((r) => setTimeout(r, 15));
    const raw = await fs.readFile(basePath, "utf8");
    await fs.writeFile(basePath, `${raw}\n`, { mode: 0o600 });
    resetWorkflowStoreCache();
    expect((await listLearnedRecipes({ actor: "agent-d", scope: "write" }))[0]!.recommendationCount).toBeUndefined();

    // Symlink sidecar -> ignored fail-closed.
    const decoy = path.join(root, "decoy.json");
    await fs.writeFile(decoy, await fs.readFile(sidecarPath, "utf8"), { mode: 0o600 });
    await fs.unlink(sidecarPath);
    await fs.symlink(decoy, sidecarPath);
    resetWorkflowStoreCache();
    expect((await listLearnedRecipes({ actor: "agent-d", scope: "write" }))[0]!.recommendationCount).toBeUndefined();
  });

  it("classifies structural vs counter-only recipe updates accurately", async () => {
    const basePath = await setupStore();
    const run = await startWorkflow({ actor: "agent-e", scope: "write", intent: "build app", project: "web" });
    await recordWorkflowStep("agent-e", run.workflow.id, step("s1", 20));
    const { recipe } = await finishWorkflow({ actor: "agent-e", workflowId: run.workflow.id, summary: "ok", success: true });

    expect(isCounterOnlyRecipeUpdate(undefined, recipe, false)).toBe(false);
    expect(isCounterOnlyRecipeUpdate(recipe, { ...recipe, attempts: 2 }, false)).toBe(true);
    expect(isCounterOnlyRecipeUpdate(recipe, { ...recipe, attempts: 2 }, true)).toBe(false);
    expect(isCounterOnlyRecipeUpdate(recipe, { ...recipe, summary: "changed" }, false)).toBe(false);
    expect(isCounterOnlyRecipeUpdate(recipe, { ...recipe, intent: "Build App" }, false)).toBe(false);
    expect(basePath).toBeTruthy();
  });
});
