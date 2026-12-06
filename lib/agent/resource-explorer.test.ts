import { afterAll, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const root = await mkdtemp(path.join(tmpdir(), "mso-resources-"));
process.env.OS_AGENT_SESSIONS_DIR = path.join(root, "sessions");
const { createAgentSession } = await import("./session-store");
const { saveSessionArtifact } = await import("./artifacts");
const { artifactPaths } = await import("./artifact-paths");
const { listOwnerResources, readOwnerResource } = await import("./resource-explorer");
afterAll(async () => { delete process.env.OS_AGENT_SESSIONS_DIR; await rm(root, { recursive: true, force: true }); });

it("lists canonical artifacts across session sources and excludes private paths and hashes", async () => {
  const first = await createAgentSession("mcp:fixture", "mcp", { title: "Morning report" });
  const second = await createAgentSession("cli:fixture", "cli", { title: "Review summary" });
  const report = Buffer.from('{"result":"synthetic morning data"}');
  const artifact = await saveSessionArtifact(first, report, { project: "Fixture", feature: "Morning", producer: "mso" });
  await saveSessionArtifact(second, report, { project: "Fixture", feature: "Review" });
  const all = await listOwnerResources(new URLSearchParams("kind=report"));
  expect(all.resources.map(row => row.source).sort()).toEqual(["cli", "mcp"]);
  const matched = await listOwnerResources(new URLSearchParams("q=morning&kind=report"));
  expect(matched.resources).toHaveLength(1);
  expect(matched.resources[0]).toMatchObject({ id: artifact.id, sessionId: first.id, project: "fixture", source: "mcp" });
  expect(JSON.stringify(matched)).not.toMatch(/principalHash|relativePath|manifestPath|sha256/);
  expect((await readOwnerResource(first.id, artifact.id))?.bytes).toEqual(report);
  expect(await readOwnerResource(second.id, artifact.id)).toBeNull();
  expect(await readOwnerResource("../outside", artifact.id)).toBeNull();
  await writeFile(path.join(artifactPaths(first).directory, artifact.relativePath), "tampered");
  await expect(readOwnerResource(first.id, artifact.id)).rejects.toThrow(/checksum/);
});
