import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

const root = await fs.mkdtemp(path.join(os.tmpdir(), "mso-graph-store-cache-"));
vi.stubEnv("OS_AGENT_SESSIONS_DIR", root);
vi.resetModules();

const store = await import("./graph-store");

function activeWebhookGraph(name: string, nodeId = "hook-1") {
  return {
    name,
    description: "webhook graph",
    status: "active" as const,
    inputs: {},
    metadata: { intent: name, normalizedIntent: name.toLowerCase() },
    nodes: [
      { id: nodeId, name: "Webhook", type: "webhook" as const, position: { x: 0, y: 0 }, config: {} },
      { id: "out", name: "Output", type: "output" as const, position: { x: 200, y: 0 }, config: {} },
    ],
    edges: [{ id: "e1", source: nodeId, target: "out" }],
  };
}

function activeScheduleGraph(name: string, nodeId = "sched-1") {
  return {
    name,
    description: "schedule graph",
    status: "active" as const,
    inputs: {},
    metadata: { intent: name, normalizedIntent: name.toLowerCase(), timezone: "UTC" },
    nodes: [
      { id: nodeId, name: "Every 5m", type: "schedule" as const, position: { x: 0, y: 0 }, config: { mode: "interval", everyMinutes: 5 } },
      { id: "out", name: "Output", type: "output" as const, position: { x: 200, y: 0 }, config: {} },
    ],
    edges: [{ id: "e1", source: nodeId, target: "out" }],
  };
}

describe("workflow graph-store in-memory cache [PM1]", () => {
  beforeEach(async () => {
    store.resetWorkflowGraphStoreCache();
    await fs.rm(path.join(root, ".workflow-graphs"), { recursive: true, force: true });
  });

  afterAll(async () => {
    store.resetWorkflowGraphStoreCache();
    vi.unstubAllEnvs();
    await fs.rm(root, { recursive: true, force: true });
  });

  it("avoids re-parsing owner files across repeated scheduler and webhook cycles", async () => {
    const g1 = await store.createWorkflowGraph("web:owner-1", activeWebhookGraph("Hook One"));
    const g2 = await store.createWorkflowGraph("web:owner-2", activeScheduleGraph("Sched Two"));
    store.resetWorkflowGraphStoreCache();

    // First cycle populates cache (1 readdir, 2 parses).
    const first = await store.listWorkflowGraphTriggerSources();
    expect(first).toHaveLength(2);
    const afterCold = store.getWorkflowGraphStoreCacheStats();
    expect(afterCold.rootReaddirs).toBe(1);
    expect(afterCold.parseCount).toBe(2);
    expect(afterCold.cachedOwners).toBe(2);

    // Subsequent scheduler & webhook lookups reuse cached entries with 0 extra parses and 0 extra readdirs.
    for (let i = 0; i < 5; i += 1) {
      const schedules = await store.listCachedScheduleTriggerSources();
      expect(schedules.map((s) => s.graph.id)).toEqual([g2.id]);
      const webhook = await store.findCachedWebhookTriggerSource(g1.id, "hook-1");
      expect(webhook?.graph.id).toBe(g1.id);
      expect(webhook?.node.id).toBe("hook-1");
    }
    const afterWarm = store.getWorkflowGraphStoreCacheStats();
    expect(afterWarm.rootReaddirs).toBe(1);
    expect(afterWarm.parseCount).toBe(2);
    expect(afterWarm.cacheHits).toBeGreaterThanOrEqual(20);
  });

  it("updates trigger indexes immediately on write, schedule disable, and delete", async () => {
    const sched = await store.createWorkflowGraph("web:owner-mut", activeScheduleGraph("Nightly"));
    const hook = await store.createWorkflowGraph("web:owner-mut", activeWebhookGraph("Inbound"));

    expect((await store.listCachedScheduleTriggerSources()).map((s) => s.graph.id)).toEqual([sched.id]);
    expect((await store.findCachedWebhookTriggerSource(hook.id, "hook-1"))?.graph.id).toBe(hook.id);

    // Disabling the schedule removes it from schedule trigger index immediately.
    const disabled = await store.setWorkflowScheduleDisabled("web:owner-mut", sched.id, sched.revision, "sched-1", true);
    expect(await store.listCachedScheduleTriggerSources()).toEqual([]);

    // Re-enabling brings it back.
    await store.setWorkflowScheduleDisabled("web:owner-mut", sched.id, disabled.revision, "sched-1", false);
    expect((await store.listCachedScheduleTriggerSources()).map((s) => s.graph.id)).toEqual([sched.id]);

    // Deleting the webhook graph removes it from the webhook index.
    await store.deleteWorkflowGraph("web:owner-mut", hook.id, hook.revision);
    expect(await store.findCachedWebhookTriggerSource(hook.id, "hook-1")).toBeNull();
  });

  it("invalidates only changed owners on external edits and discovers externally added owners", async () => {
    const g1 = await store.createWorkflowGraph("web:ext-1", activeWebhookGraph("Hook A"));
    const g2 = await store.createWorkflowGraph("web:ext-2", activeScheduleGraph("Sched B"));
    store.resetWorkflowGraphStoreCache();

    await store.listWorkflowGraphTriggerSources();
    expect(store.getWorkflowGraphStoreCacheStats().parseCount).toBe(2);

    // Externally update owner-1's graphs.json (rename graph).
    const owner1 = store.workflowGraphOwner("web:ext-1");
    const owner1File = path.join(root, ".workflow-graphs", owner1, "graphs.json");
    const raw1 = JSON.parse(await fs.readFile(owner1File, "utf8")) as { graphs: Array<{ name: string }> };
    raw1.graphs[0]!.name = "Hook A External";
    await new Promise((r) => setTimeout(r, 15));
    const tmp1 = `${owner1File}.ext.tmp`;
    await fs.writeFile(tmp1, JSON.stringify(raw1, null, 2) + "\n", { mode: 0o600 });
    await fs.rename(tmp1, owner1File);

    const webhook = await store.findCachedWebhookTriggerSource(g1.id, "hook-1");
    expect(webhook?.graph.name).toBe("Hook A External");
    // Only 1 owner was re-parsed (total 3, not 4).
    expect(store.getWorkflowGraphStoreCacheStats().parseCount).toBe(3);

    // Externally create a brand new owner-3 directory, then do a local write to owner-2.
    const owner3 = store.workflowGraphOwner("web:ext-3");
    const owner3Dir = path.join(root, ".workflow-graphs", owner3);
    await new Promise((r) => setTimeout(r, 15));
    await fs.mkdir(owner3Dir, { recursive: true, mode: 0o700 });
    const g3Payload = {
      version: 2,
      owner: owner3,
      principal: "web:ext-3",
      graphs: [{ ...g1, id: "00000000-0000-4000-8000-000000000003", name: "External Owner Hook" }],
    };
    await fs.writeFile(path.join(owner3Dir, "graphs.json"), JSON.stringify(g3Payload, null, 2) + "\n", { mode: 0o600 });

    // Local write to existing owner-2 must NOT clobber root mtime and hide owner-3!
    await store.setWorkflowScheduleDisabled("web:ext-2", g2.id, g2.revision, "sched-1", true);

    const extHook = await store.findCachedWebhookTriggerSource("00000000-0000-4000-8000-000000000003", "hook-1");
    expect(extHook?.principal).toBe("web:ext-3");
    expect(extHook?.graph.name).toBe("External Owner Hook");
  });

  it("evicts stale cached triggers when a file is deleted or corrupted externally", async () => {
    const hook = await store.createWorkflowGraph("web:corrupt", activeWebhookGraph("Hook Corrupt"));
    expect((await store.findCachedWebhookTriggerSource(hook.id, "hook-1"))?.graph.id).toBe(hook.id);

    const owner = store.workflowGraphOwner("web:corrupt");
    const target = path.join(root, ".workflow-graphs", owner, "graphs.json");

    // Corrupt JSON on disk -> stale webhook must be evicted, not served from cache.
    await new Promise((r) => setTimeout(r, 15));
    await fs.writeFile(target, "{not valid json", { mode: 0o600 });
    expect(await store.findCachedWebhookTriggerSource(hook.id, "hook-1")).toBeNull();

    // Restore valid graph, confirm cached, then delete file externally.
    await fs.unlink(target);
    const hook2 = await store.createWorkflowGraph("web:corrupt", activeWebhookGraph("Hook Recreated"));
    expect((await store.findCachedWebhookTriggerSource(hook2.id, "hook-1"))?.graph.id).toBe(hook2.id);

    await fs.unlink(target);
    expect(await store.findCachedWebhookTriggerSource(hook2.id, "hook-1")).toBeNull();
  });

  it("deep-clones cached results so caller mutations cannot corrupt the store cache", async () => {
    const hook = await store.createWorkflowGraph("web:clone", activeWebhookGraph("Original"));
    const first = await store.findCachedWebhookTriggerSource(hook.id, "hook-1");
    first!.graph.name = "Mutated";
    first!.node.disabled = true;

    const second = await store.findCachedWebhookTriggerSource(hook.id, "hook-1");
    expect(second?.graph.name).toBe("Original");
    expect(second?.node.disabled).toBeUndefined();
  });
});
