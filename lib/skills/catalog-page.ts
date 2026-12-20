import { DEFAULT_CAPABILITY_RESULT_BYTES } from "@/lib/capabilities/result-budget";
import { skillIsExecutableByDefault, type SkillInfo, type SkillScanReport } from "./catalog-types";
import { compactSkillContract } from "./skill-contract";

const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

function row(skill: SkillInfo) {
  const description = skill.description.slice(0, 600);
  return {
    id: skill.id, name: skill.name, source: skill.source, trust: skill.trust,
    description, instructionsReadable: skillIsExecutableByDefault(skill),
    ...(description !== skill.description ? { descriptionTruncated: true } : {}),
    ...(skill.project ? { project: skill.project } : {}),
    ...(skill.provenance ? { provenance: skill.provenance } : {}),
    ...(skill.contract ? { contract: compactSkillContract(skill.contract) } : {}),
  };
}

type Ambiguity = { projectId: string; name: string; path: string; rootId: string };

// The result budget normally degrades large objects to a JSON preview. Never
// lose the next row offset or the signed scan cursor in that projection.
export function skillPage(matched: SkillInfo[], scan: SkillScanReport, offset: number, limit: number, ambiguousProjects?: Ambiguity[]) {
  const continuation = scan.continuation;
  const report = continuation && size(scan) > 8192 ? {
    ...scan, continuation: { ...continuation, pendingRoots: [], cursors: [], diagnosticsOmitted: true },
  } : scan;
  const meta = {
    total: matched.length, offset, limit, scan: report,
    ...(ambiguousProjects ? { ambiguousProjects: ambiguousProjects.slice(0, 8),
      ambiguousProjectCount: ambiguousProjects.length } : {}),
  };
  while (meta.ambiguousProjects?.length && size(meta) > 16 * 1024) meta.ambiguousProjects.pop();
  let available = DEFAULT_CAPABILITY_RESULT_BYTES - size(meta) - 128;
  const skills: ReturnType<typeof row>[] = [];
  for (const skill of matched.slice(offset, offset + limit)) {
    let item: ReturnType<typeof row> & { detailsOmitted?: boolean } = row(skill);
    if (size(item) > available && !skills.length) {
      // An oversized optional contract can be read separately via skills_read.
      item = { ...item, provenance: undefined, contract: undefined, detailsOmitted: true };
    }
    const cost = size(item) + 1;
    if (cost > available) break;
    skills.push(item);
    available -= cost;
  }
  const nextOffset = offset + skills.length, hasMore = nextOffset < matched.length;
  if (available < 0 || (hasMore && !skills.length)) throw new Error("Skill catalog metadata exceeds the page budget");
  return { ...meta, skills, hasMore, ...(hasMore ? { nextOffset } : {}) };
}
