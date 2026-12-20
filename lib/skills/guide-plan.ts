import type { SkillInfo } from "./catalog-types";

// Ordered *reading* dependencies. In particular, repair and release are
// separate intents. A diagnostic plan must never schedule a release.
const requires = new Map<string, string[]>([
  ["mso-mcp-feature-engineering", ["mso-agent-bootstrap"]],
  ["mso-agent-fleet", ["mso-agent-bootstrap"]],
  ["a2a", ["mso-agent-bootstrap"]],
  ["provider-automation", ["integrations"]],
  ["mso-project-deploy", ["integrations", "mso-repo-work"]],
  ["mso-deploy", ["mso-repo-work"]],
]);

export function guidePlan(id: string, rows: SkillInfo[], edges: ReadonlyMap<string, string[]> = requires) {
  const trusted = new Map(rows.filter(s => s.trust === "official" && s.contract).map(s => [s.id, s]));
  const seen = new Set<string>(), pending = new Set<string>();
  const stages: Array<{ id: string; checks: string[] }> = [];
  function visit(key: string): boolean {
    if (seen.has(key)) return true;
    const row = trusted.get(key);
    if (!row || pending.has(key)) return false;
    pending.add(key);
    for (const dependency of edges.get(key) ?? []) if (!visit(dependency)) return false;
    pending.delete(key);
    seen.add(key);
    const life = row.contract?.lifecycle;
    stages.push({ id: key, checks: [...(life?.validate ?? []), ...(life?.verify ?? [])].slice(0, 10) });
    return true;
  }
  return visit(id) ? stages : undefined;
}
