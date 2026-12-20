import type { Scope } from "@/lib/capabilities/scope";
import { projectCandidateRevision, searchProjectCandidateIndex } from "@/lib/host/project-candidate-index";
import { inspectProject, type ProjectResolution } from "@/lib/host/projects-api";
import { findReusableRecipe, recipeMaturity, type WorkflowCandidatePool } from "@/lib/workflow";
import { searchSkillMemory } from "@/lib/skills/search";
import { ambiguousIntent, isGuideAlias } from "@/lib/skills/intent";
import type { McpTool } from "./tool-kit";
export async function workflowStartCandidateContext(input: {
  intent: string;
  recipeOwner: string;
  scope: Scope;
  project: ProjectResolution | null;
  projectHint?: string;
  repository?: Awaited<ReturnType<typeof inspectProject>>;
  catalogMatched: boolean;
  routedTools: McpTool[];
  readOnly?: boolean;
  cachePartition?: string;
}) {
  const { intent, recipeOwner, scope, project, projectHint, repository, catalogMatched, routedTools } = input;
  const recipeProject = project?.path ?? projectHint;
  const reuse = !input.readOnly && !ambiguousIntent(intent) && !isGuideAlias(intent) && !routedTools.some(t => t.name === intent)
    && !/^[\w-]+$/.test(intent) && !(projectHint && !project);
  const reusableRecipe = reuse && recipeProject
    ? await findReusableRecipe({ actor: recipeOwner, scope: scope, intent, project: recipeProject }).catch(() => undefined)
    : undefined;
  const reusablePool = reusableRecipe?.candidatePool;
  let search: Awaited<ReturnType<typeof searchSkillMemory>>;
  if (reusableRecipe && reusablePool) {
    const availableTools = new Set(routedTools.map((tool) => tool.name));
    const missingTools = [...new Set(reusableRecipe.bestSteps.map((step) => step.tool).filter((tool) => !availableTools.has(tool)))];
    const maturity = recipeMaturity(reusableRecipe).maturity;
    const recipeHit = {
      kind: "recipe" as const,
      id: reusableRecipe.id,
      name: reusableRecipe.intent,
      score: 1,
      description: reusableRecipe.summary,
      source: "learned",
      trust: "local",
      successRate: reusableRecipe.attempts ? Math.round((reusableRecipe.successes / reusableRecipe.attempts) * 1000) / 10 : 0,
      fastestDurationMs: reusableRecipe.fastestDurationMs,
      attempts: reusableRecipe.attempts,
      maturity,
      steps: reusableRecipe.bestSteps.map((step) => ({
        tool: step.tool, target: step.target, args: step.args, durationMs: step.durationMs,
      })),
      ...(missingTools.length ? { missingTools } : {}),
    };
    search = {
      engine: "candidate-pool-reuse-v1",
      query: intent,
      hits: [
        recipeHit,
        ...reusablePool.skillIds.slice(0, 4).map((id) => ({
          kind: "skill" as const,
          id,
          name: id,
          score: 0.5,
          description: "Reused candidate skill id. Read the current trusted skill before using its instructions.",
          source: "recipe-pool",
          trust: "local",
        })),
      ],
      catalog: { truncated: false, truncationReasons: [], scannedRoots: 0, scannedProjects: 0 },
      ...(maturity === "observed" || missingTools.length ? {} : { recommendedRecipe: recipeHit }),
    };
  } else {
    search = await searchSkillMemory(intent, {
      topK: catalogMatched ? 5 : 7,
      cachePartition: input.cachePartition, readOnly: input.readOnly, recipeProject: project?.path,
      ...(reuse ? { recipeAccess: { actor: recipeOwner, scope } } : {}),
      toolDocs: routedTools.map((tool) => ({
        name: tool.name, description: tool.description, scope: tool.scope, inputSchema: tool.inputSchema,
      })),
    });
  }
  const candidateRevision = project ? projectCandidateRevision(repository) : undefined;
  const candidateSearch = project && candidateRevision
    ? await searchProjectCandidateIndex({
      projectPath: project.path,
      query: intent,
      revision: candidateRevision,
      limit: 12,
      ...(reusablePool?.paths.length ? { seedPaths: reusablePool.paths, reuseOnly: true } : {}),
    }).catch(() => undefined)
    : undefined;
  const discoveredPool: WorkflowCandidatePool | undefined = project && candidateRevision ? {
    version: 1,
    revision: candidateRevision,
    paths: candidateSearch?.candidates.map((candidate) => candidate.path).slice(0, 24) ?? [],
    skillIds: search.hits.filter((hit) => hit.kind === "skill").map((hit) => hit.id).slice(0, 16),
    connectionIds: reusablePool?.connectionIds.slice(0, 16) ?? [],
    mcpAliases: reusablePool?.mcpAliases.slice(0, 16) ?? [],
    ...(candidateSearch?.truncated ? { truncated: true } : {}),
    ...(candidateSearch?.cursor ? { cursor: candidateSearch.cursor } : {}),
    ...(reusableRecipe ? { reusedFromRecipe: reusableRecipe.id } : {}),
  } : undefined;
  // A live seed pass validates reused paths. Do not merge stale path strings back in.
  const candidatePool = discoveredPool ?? reusablePool;
  return { search, reusablePool, candidateSearch, candidatePool };
}

export function compactWorkflowSearch(search: Awaited<ReturnType<typeof searchSkillMemory>>) {
  return {
    engine: search.engine, selection: search.selection, guides: search.guides,
    query: search.query,
    catalog: search.catalog,
    hits: search.hits.slice(0, 5).map((hit) => ({
      kind: hit.kind, id: hit.id, name: hit.name, score: hit.score,
      description: hit.description.slice(0, 600), source: hit.source, trust: hit.trust, scope: hit.scope, project: hit.project,
      successRate: hit.successRate, attempts: hit.attempts, maturity: hit.maturity, missingTools: hit.missingTools, contract: hit.contract,
    })),
    recommendedRecipe: search.recommendedRecipe ? {
      ...search.recommendedRecipe,
      description: search.recommendedRecipe.description.slice(0, 800),
      steps: search.recommendedRecipe.steps?.slice(0, 12),
    } : undefined,
  };
}
