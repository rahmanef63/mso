import type { SkillInfo } from "./catalog-types";

// Hints only rank reviewed guides. They cannot authorize a tool or execute a step.
const cues: Record<string, RegExp> = {
  a2a: /\b(a2a|agent to agent|antar agen|external (?:ai )?cli|cli (?:agen )?eksternal)\b/,
  integrations: /\b(credential\w*|kredensial|api key|kunci api|koneksi penyedia|provider connection|private setup)\b/,
  mso: /\b(panduan umum|general guide|operating|mengoperasikan)\b.*\bmso\b/,
  "mso-agent-bootstrap": /\b(first (?:call|steps?)|do first|langkah (?:awal|pertama)|baru tersambung|orientasi|onboarding)\b/,
  "mso-agent-fleet": /\b(orca|opencode|armada agen|agent fleet|subagents?)\b/,
  "mso-apps": /\b(peta aplikasi|aplikasi mso|mso apps|app catalog|app capabilities)\b/,
  "mso-camoufox": /\b(camoufox|vnc|peramban)\b/,
  "mso-deploy": /\b(ship(?:ping)?|deploy|rilis|merilis|release|upgrad(?:e|ing)|memperbarui|perbarui|tingkatkan)\b.{0,24}\bmso\b|\bmso (?:release|deployment|itself|upgrade)\b/,
  "mso-image-editor": /\b(editor gambar|dokumen gambar|image editor|image documents?)\b|\b(edit(?:ing)?|sunting|menyunting|mengedit)\b.{0,20}\b(foto|photos?|gambar|images?)\b/,
  "mso-list": /\b(inventaris|inventory|cakupan rute|route coverage|audit|daftar kemampuan)\b.*\b(api|mso|capabilities|rute|routes?)\b|\b(api|rute|routes?)\b.{0,32}\b(audit|inventory|inventaris|coverage|cakupan)\b/,
  "mso-mcp-feature-engineering": /\b(mcp|tool)\b.{0,35}\b(schema|skema|descriptor|parameters?|client actions?|aksi klien)\b|\b(schema|skema|descriptor|parameters?|perbaiki tool)\b.{0,24}\bmcp\b/,
  "mso-project-deploy": /\b(vercel|dokploy|project deployment|deploy proyek|rilis proyek|merilis proyek|deploying a project)\b/,
  "mso-repo-work": /\b(git|repository|repositori|worktree|pull request|ubah kode|edit code)\b/,
  "mso-service-debug": /\b(diagnos\w*|mendiagnos\w*|gangguan|bermasalah|service failure|debug|troubleshoot\w*|gagal update)\b|\b(layanan|service)\b.{0,24}\b(mati|gagal|macet|down|failed|crashed)\b/,
  "mso-skill-authoring": /\b(skill|panduan)\b.{0,35}\b(baru|template|templat|authoring)\b|\b(create|write|membuat|buat)\b.{0,24}\bskill\b/,
  "provider-automation": /\b(otomasi|otomatisasi|berulang|repeatable|automating|automation)\b.{0,35}\b(api|workflow|provider|penyedia)\b|\bapi\b.{0,30}\b(berulang|automation)\b/,
};

export const normalizeIntent = (q: string) => q.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
export function restrictToReads(q: string) {
  const intent = normalizeIntent(q).replace(/\b(?:no|without|tanpa) (?:production )?downtime\b/g, "");
  return /\b(jangan|tanpa|tidak boleh|dilarang|ga usah|nggak usah|tidak perlu|jgn|do not|don t|never|avoid|without|no|not)\b/.test(intent)
    || /\b(read only|hanya (?:baca|cek|periksa|lihat)|(?:cek|periksa|lihat) (?:status\w* )?(?:saja|aja)|only (?:read|check|inspect)|status only)\b/.test(intent);
}

export function officialCue(skill: SkillInfo, normalized: string) {
  return skill.trust === "official" && Object.hasOwn(cues, skill.id) && cues[skill.id].test(normalized);
}

// Reserve short names only if no exact catalog ID claims them. In particular
// "deploy" cannot select host deployment over a project deployment.
const aliases = new Map([
  ["bootstrap", "mso-agent-bootstrap"], ["orientasi mso", "mso-agent-bootstrap"],
  ["service debug", "mso-service-debug"], ["diagnosis layanan", "mso-service-debug"],
  ["repo work", "mso-repo-work"], ["project deploy", "mso-project-deploy"],
  ["skill authoring", "mso-skill-authoring"], ["integrasi", "integrations"],
  ["agent fleet", "mso-agent-fleet"], ["image editor", "mso-image-editor"],
  ["audit mso", "mso-list"], ["camoufox", "mso-camoufox"],
]);

export function ambiguousIntent(query: string) {
  return /^(deploy|rilis|release|hapus|delete|deploy it|rilis saja)$/.test(normalizeIntent(query));
}

export function preferHealth(tool: string, query: string) {
  return tool === "sys_stats" && /\b(status(?:nya)?|health|kesehatan)\b/.test(query)
    && !/\b(apps?|aplikasi|browser|peramban|job|flow|workflow|agent|agen|proyek|project)\b/.test(query);
}

export function isGuideAlias(text: string) {
  return aliases.has(normalizeIntent(text));
}

export type Candidate = { id: string; kind: string; trust?: string; score: number };
export type Decision = { status: "exact" | "alias" | "suggested"; id: string; kind: string }
  | { status: "ambiguous" | "none" | "read-only" };

export function rankCandidates<T extends Candidate>(hits: T[], query: string, readOnly: boolean) {
  const actionable = hits.filter(h => h.kind !== "recipe" && h.trust !== "untrusted");
  const exact = actionable.filter(h => h.id === query);
  const normalized = normalizeIntent(query);
  const alias = aliases.get(normalized);
  const picks = exact.length ? exact : actionable.filter(h => h.kind === "skill" && h.trust === "official" && h.id === alias);
  const ranked = hits.filter(h => h.score >= 0.04 || picks.includes(h)).sort((a, b) =>
    Number(picks.includes(b)) - Number(picks.includes(a)) || b.score - a.score || a.id.localeCompare(b.id) || a.kind.localeCompare(b.kind));
  const [first, second] = ranked;
  let selection: Decision;
  if (readOnly) selection = { status: "read-only" };
  else if (picks.length === 1) selection = { status: exact.length ? "exact" : "alias", id: first.id, kind: first.kind };
  else if (picks.length > 1 || ambiguousIntent(normalized)) selection = { status: "ambiguous" };
  else if (!first || first.score < 0.3 || first.trust === "untrusted") selection = { status: "none" };
  else if (second && first.score < second.score * 1.25) selection = { status: "ambiguous" };
  else selection = { status: "suggested", id: first.id, kind: first.kind };
  return { ranked, selection };
}
