import { afterAll, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { relatedRepoMemory, repoMemoryTimeline } from "./repo-memory-insights";
import { upsertRepoMemory } from "./repo-memory";

const root = await fs.mkdtemp(path.join(os.tmpdir(), "mso-memory-insights-"));
vi.stubEnv("OS_FS_READ_ROOTS", root);
const project = path.join(root, "source");
await fs.mkdir(project);

afterAll(async () => { vi.unstubAllEnvs(); await fs.rm(root, { recursive: true, force: true }); });

describe("repo memory insights", () => {
  it("derives explicit and conflict relations without an embedding/model call", async () => {
    const automated = await upsertRepoMemory(project, {
      kind: "test", title: "Reconnect smoke", summary: "Reconnect works", source: "automation", result: "pass",
      status: "confirmed", scope: ["runtime/reconnect"], tags: ["reconnect"], confidence: 0.9,
    });
    const manual = await upsertRepoMemory(project, {
      kind: "test", title: "Reconnect manual regression", summary: "Still freezes after reconnect", source: "user-manual", result: "fail",
      status: "active", scope: ["runtime/reconnect"], tags: ["reconnect"], confidence: 1,
    });
    const fixed = await upsertRepoMemory(project, {
      kind: "debug", title: "Reconnect fix", summary: "Replaced stale receiver state", source: "agent", result: "pass",
      status: "confirmed", scope: ["runtime/reconnect"], tags: ["reconnect"], supersedes: [manual.id],
    });

    const conflict = await relatedRepoMemory(project, manual.id);
    expect(conflict?.relations).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "conflicts-with", targetId: automated.id }),
      expect.objectContaining({ type: "superseded-by", targetId: fixed.id }),
    ]));
  });

  it("returns a compact chronological projection and query filter", async () => {
    const timeline = await repoMemoryTimeline(project, { query: "reconnect", includeHistory: true, limit: 10 });
    expect(timeline.length).toBeGreaterThanOrEqual(3);
    expect(timeline.every((event) => event.summary.length <= 600)).toBe(true);
    expect(timeline.every((event) => event.title.toLowerCase().includes("reconnect") || event.summary.toLowerCase().includes("reconnect"))).toBe(true);
  });
});
