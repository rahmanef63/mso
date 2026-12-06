import { ARTIFACT_ID, readArtifactManifest } from "./artifact-manifest";
import { readSessionArtifact } from "./artifacts";
import { listSessionIds, readSessionFile } from "./session-files";
import { SESSION_ID } from "./session-paths";
import type { SessionArtifact } from "./artifact-types";

function resourceMetadata(artifact: SessionArtifact, session: { id: string; name: string; title: string; source: string }) {
  const { id, filename, kind, mimeType, project, feature, producer, createdAt, bytes, workflowId } = artifact;
  return { id, filename, kind, mimeType, project, feature, producer, createdAt, bytes, workflowId,
    sessionId: session.id, sessionName: session.name, sessionTitle: session.title, source: session.source };
}

const PAGE_SESSIONS = 20;
export async function listOwnerResources(params: URLSearchParams) {
  const before = params.get("before") || undefined;
  const kind = params.get("kind") || "";
  const query = (params.get("q") || "").trim().toLowerCase();
  if ((before && !SESSION_ID.test(before)) || !["", "screenshot", "report"].includes(kind) || query.length > 160)
    throw new Error("invalid resource filter");
  const ids = (await listSessionIds()).reverse().filter(id => !before || id < before);
  const page = ids.slice(0, PAGE_SESSIONS);
  const chunks = await Promise.allSettled(page.map(async id => {
    const session = await readSessionFile(id);
    if (!session) return [];
    const manifest = await readArtifactManifest({ id, principalHash: session.principalHash });
    return manifest.artifacts.map(entry => resourceMetadata(entry, session));
  }));
  const resources = chunks.flatMap(row => row.status === "fulfilled" ? row.value : [])
    .filter(row => (!kind || row.kind === kind) &&
      (!query || [row.filename, row.project, row.feature, row.producer, row.sessionName, row.sessionTitle, row.source].some(value => value?.toLowerCase().includes(query))))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
  return {
    resources,
    unavailableSources: chunks.filter(row => row.status === "rejected").length,
    nextBefore: ids.length > PAGE_SESSIONS ? page.at(-1) : null,
  };
}

export async function readOwnerResource(sessionId: string, artifactId: string) {
  if (!SESSION_ID.test(sessionId) || !ARTIFACT_ID.test(artifactId)) return null;
  const session = await readSessionFile(sessionId);
  if (!session) return null;
  try {
    return await readSessionArtifact({ id: session.id, principalHash: session.principalHash }, artifactId);
  } catch (error) {
    if (error instanceof Error && error.message === "artifact expired or not found") return null;
    throw error;
  }
}
