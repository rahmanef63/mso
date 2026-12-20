import { catalogSkillsDetailed, type ProjectRef, type SkillInfo, type SkillScanReport } from "./catalog";
import { listLearnedRecipes, type LearnedRecipe, type RecipeAccess, type RecipeMaturity } from "@/lib/workflow";
import { recipeMaturity } from "@/lib/workflow/maturity";
import { embedSkillText, hybridSemanticScore, prepareSemanticQuery, SKILL_EMBEDDING_VERSION } from "./semantic";
import { compactSkillContract } from "./skill-contract";
import { documentVector } from "./search-index";
import { guidePlan } from "./guide-plan";
import { normalizeIntent, officialCue, preferHealth, rankCandidates, restrictToReads, type Decision } from "./intent";

export type SkillSearchToolDoc = {
  name: string;
  description: string;
  scope: string;
  inputSchema?: { properties?: Record<string, unknown> };
};

export type SkillSearchHit = {
  kind: "recipe" | "skill" | "tool";
  id: string;
  name: string;
  /** Set when the hit is a skill that lives inside a project checkout. */
  project?: ProjectRef;
  score: number;
  description: string;
  source?: string;
  trust?: string;
  scope?: string;
  successRate?: number;
  fastestDurationMs?: number;
  attempts?: number;
  maturity?: RecipeMaturity;
  steps?: Array<{ tool: string; target?: string; args?: Record<string, string | number | boolean>; durationMs?: number }>;
  missingTools?: string[];
  contract?: ReturnType<typeof compactSkillContract>;
};

export type SkillSearchOptions = {
  topK?: number;
  cursor?: string;
  cachePartition?: string;
  recipeProject?: string;
  readOnly?: boolean;
  includeUntrusted?: boolean;
  toolDocs?: SkillSearchToolDoc[];
  appDir?: string;
  homeDir?: string;
  /** Forwarded to catalogSkills; `[]` restricts the search to global roots. */
  projects?: ProjectRef[];
  /** Explicit recipe visibility. Omit to search skills/tools only. */
  recipeAccess?: RecipeAccess;
};

function skillQuality(skill: SkillInfo): number {
  if (skill.trust === "official") return 0.09;
  if (skill.trust === "verified") return 0.07;
  if (skill.trust === "local") return 0.08;
  return -0.12;
}

function recipeQuality(recipe: LearnedRecipe): number {
  const successRate = recipe.attempts ? recipe.successes / recipe.attempts : 0;
  const evidence = Math.min(recipe.attempts, 6) / 6;
  return successRate * 0.13 + evidence * 0.05 + (recipe.successes > 0 ? 0.02 : 0);
}

export async function searchSkillMemory(query: string, options: SkillSearchOptions = {}): Promise<{
  engine: string;
  query: string;
  hits: SkillSearchHit[];
  /** What the underlying catalog build could NOT cover. A search over a truncated
   *  catalog is a search over part of the box, and the caller has to be able to say so. */
  catalog: SkillScanReport;
  recommendedRecipe?: SkillSearchHit;
  selection?: Decision;
  guides?: ReturnType<typeof guidePlan>;
}> {
  const preparedQuery = prepareSemanticQuery(query);
  const q = preparedQuery.raw;
  const normalized = normalizeIntent(q);
  const readOnly = options.readOnly || restrictToReads(q);
  const partition = options.cachePartition ?? JSON.stringify(options.recipeAccess ?? null);
  const score = (identity: string, text: string) =>
    hybridSemanticScore(preparedQuery, text, documentVector(partition, identity, text));
  const topK = Math.min(Math.max(Math.round(options.topK ?? 8), 1), 20);
  const hits: SkillSearchHit[] = [];
  const availableTools = options.toolDocs ? new Set(options.toolDocs.map((t) => t.name)) : null;

  const recipes = !readOnly && options.recipeAccess ? await listLearnedRecipes(options.recipeAccess) : [];
  for (const recipe of recipes) {
    if (options.recipeProject && recipe.project !== options.recipeProject) continue;
    const maturity = recipeMaturity(recipe);
    const text = [
      recipe.intent,
      ...(recipe.intentAliases ?? []),
      recipe.project,
      recipe.summary,
      recipe.bestSteps.map((s) => `${s.tool} ${s.target ?? ""}`).join(" "),
    ].filter(Boolean).join("\n");
    const raw = hybridSemanticScore(preparedQuery, text, recipe.embeddingVersion === SKILL_EMBEDDING_VERSION ? recipe.embedding : embedSkillText(text));
    const missingTools = availableTools
      ? [...new Set(recipe.bestSteps.map((s) => s.tool).filter((tool) => !availableTools.has(tool)))]
      : [];
    hits.push({
      kind: "recipe",
      id: recipe.id,
      name: recipe.intent,
      score: Math.max(0, Math.min(1, raw + recipeQuality(recipe) - missingTools.length * 0.15)),
      description: recipe.summary,
      source: "learned",
      trust: "local",
      successRate: recipe.attempts ? Math.round((recipe.successes / recipe.attempts) * 1000) / 10 : 0,
      fastestDurationMs: recipe.fastestDurationMs,
      attempts: recipe.attempts,
      maturity: maturity.maturity,
      steps: recipe.bestSteps.map((s) => ({ tool: s.tool, target: s.target, args: s.args, durationMs: s.durationMs })),
      ...(missingTools.length ? { missingTools } : {}),
    });
  }

  const excerpts = new WeakMap<SkillInfo, string>();
  const { skills, scan } = await catalogSkillsDetailed({
    appDir: options.appDir, homeDir: options.homeDir, projects: options.projects, cursor: options.cursor, excerpts,
  });
  for (const skill of skills) {
    if (!options.includeUntrusted && skill.trust === "untrusted") continue;
    if (readOnly && !(skill.trust === "official" && skill.contract?.context.mode === "read")) continue;
    const content = excerpts.get(skill) ?? "";
    const contractText = skill.contract ? JSON.stringify(compactSkillContract(skill.contract)) : "";
    const text = `${skill.id}\n${skill.name}\n${skill.project?.name ?? ""}\n${skill.description}\n${contractText}\n${content}`;
    const base = score(JSON.stringify([skill.source, skill.trust, skill.path]), text) + skillQuality(skill);
    hits.push({
      kind: "skill",
      id: skill.id,
      name: skill.name,
      ...(skill.project ? { project: skill.project } : {}),
      score: Math.max(0, Math.min(1, base + (officialCue(skill, normalized) ? 0.55 : 0))),
      description: skill.description,
      source: skill.source,
      trust: skill.trust,
      ...(skill.contract ? { contract: compactSkillContract(skill.contract) } : {}),
    });
  }

  for (const tool of options.toolDocs ?? []) {
    if (readOnly && tool.scope !== "read") continue;
    const params = Object.keys(tool.inputSchema?.properties ?? {}).join(" ");
    const text = `${tool.name}\n${tool.description}\n${params}`;
    hits.push({
      kind: "tool",
      id: tool.name,
      name: tool.name,
      score: Math.min(1, score(tool.scope, text) + (readOnly && preferHealth(tool.name, normalized) ? 0.7 : 0.055)),
      description: tool.description,
      source: "mcp",
      trust: "official",
      scope: tool.scope,
    });
  }

  const { ranked, selection } = rankCandidates(hits, q, readOnly);
  // Unknown text may have accidental vector collisions. Never present a
  // mutation or a learned sequence as the first fallback for such a query.
  const safeFallback = (h: SkillSearchHit) => h.kind === "tool" ? h.scope === "read"
    : h.kind === "skill" && (h.trust === "untrusted" || h.contract?.mode === "read");
  const candidates = selection.status === "none" ? ranked.filter(safeFallback) : selection.status === "ambiguous"
    ? ranked.filter(h => h.kind === "skill" || (h.kind === "tool" && h.scope === "read")) : ranked;
  const sorted = candidates.slice(0, topK)
    .map((h) => ({ ...h, score: Math.round(h.score * 1000) / 1000 }));
  return {
    engine: SKILL_EMBEDDING_VERSION,
    query: q,
    hits: sorted,
    selection,
    guides: "id" in selection && selection.kind === "skill" ? guidePlan(selection.id, skills) : undefined,
    catalog: scan,
    recommendedRecipe: selection.status !== "suggested" ? undefined : sorted.find((h) =>
      h.kind === "recipe" && !h.missingTools?.length && h.score >= 0.22 && h.maturity !== "observed" && (h.attempts ?? 0) >= 2,
    ),
  };
}
