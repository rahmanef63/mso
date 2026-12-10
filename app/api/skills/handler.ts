import { MsoRequest, MsoResponse } from "@/lib/http/mso-fetch";
import { requireSession } from "@/lib/auth/require-session";
import { IS_DEMO } from "@/lib/demo";
import { catalogSkillsDetailed, resolveSkill, readSkillFile, type SkillInfo } from "@/lib/skills/catalog";
import { catalogTtl } from "@/lib/skills/catalog-ttl";
import { listLearnedRecipes } from "@/lib/workflow";
import { searchSkillMemory } from "@/lib/skills/search";

const demoSkills: SkillInfo[] = [
  { id: "camoufox-browse", name: "camoufox-browse", path: "demo://camoufox-browse", description: "Browser automation playbook for Camoufox.", source: "bundled", trust: "verified" },
  { id: "vps-alfa", name: "vps-alfa", path: "demo://vps-alfa", description: "Patrol and assist VPS terminal panes.", source: "mso", trust: "official" },
];

export async function handleGetSkills(req: MsoRequest): Promise<Response> {
  const name = req.msoUrl.searchParams.get("name");
  const query = req.msoUrl.searchParams.get("q")?.trim();
  if (IS_DEMO) {
    if (query) {
      const q = query.toLowerCase();
      return MsoResponse.json({
        engine: "demo",
        query,
        hits: demoSkills
          .filter((s) => `${s.name} ${s.description}`.toLowerCase().includes(q))
          .map((s) => ({ kind: "skill", id: s.id, name: s.name, score: 1, description: s.description, source: s.source, trust: s.trust })),
      });
    }
    const skill = name ? resolveSkill(demoSkills, name).skill : null;
    return skill
      ? MsoResponse.json({ skill, content: `# ${skill.name}\n\n${skill.description}\n\nDemo mode only lists this skill; it does not run host automation.` })
      : MsoResponse.json({ skills: demoSkills, recipes: [] });
  }
  if (!(await requireSession("owner"))) return MsoResponse.json({ error: "Unauthorized" }, { status: 401 });

  if (query) {
    const { TOOLS } = await import("@/lib/mcp/tools");
    return MsoResponse.json(await searchSkillMemory(query, {
      recipeAccess: { ownerView: true },
      topK: Number(req.msoUrl.searchParams.get("top") ?? 8),
      includeUntrusted: req.msoUrl.searchParams.get("include_untrusted") === "1",
      toolDocs: TOOLS.map((t) => ({ name: t.name, description: t.description, scope: t.scope, inputSchema: t.inputSchema })),
    }));
  }

  if (name) {
    const { skills } = await catalogSkillsDetailed();
    const { skill, ambiguous } = resolveSkill(skills, name);
    // A bare name matching several projects is not a 404 and must not be a guess:
    // returning one project's instructions under another's name is the whole bug.
    if (ambiguous) return MsoResponse.json({ error: "ambiguous", candidates: ambiguous }, { status: 409 });
    if (!skill) return MsoResponse.json({ error: "not_found" }, { status: 404 });
    const content = await readSkillFile(skill.path);
    if (content === null) return MsoResponse.json({ error: "not_found" }, { status: 404 });
    return MsoResponse.json({ skill, content: content.slice(0, 24_000), truncated: content.length > 24_000 });
  }

  const refresh = req.msoUrl.searchParams.get("refresh") === "1" || req.msoUrl.searchParams.get("refresh") === "true";
  const { skills, scan } = await catalogTtl.get({ refresh });
  const recipes = (await listLearnedRecipes({ ownerView: true })).map((r) => ({
    id: r.id, intent: r.intent, project: r.project, summary: r.summary, attempts: r.attempts,
    successes: r.successes, failures: r.failures, fastestDurationMs: r.fastestDurationMs, updatedAt: r.updatedAt,
  }));
  return MsoResponse.json({ skills, recipes, scan });
}
