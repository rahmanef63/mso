import assert from "node:assert/strict";
import test from "node:test";
import { readAgentGroups } from "../src/lib/agent-group/agent-group-api.ts";
import { readAgentVault, syncAgentVault } from "../src/lib/agent-vault/agent-vault-api.ts";
import { readModels } from "../src/lib/assistant/assistant-api.ts";
import { readMcpStatus } from "../src/lib/settings/settings-mcp-api.ts";
import { inspectProjectMcp } from "../src/lib/settings/settings-project-mcp-api.ts";
import { readMcpInstallations } from "../src/lib/catalog/catalog-mcp-api.ts";
import { readA2AState } from "../src/lib/settings/settings-a2a-api.ts";
import { readMemories, readMemoryBackupHistory, readMemoryBackupPreview } from "../src/lib/settings/settings-mem-api.ts";
import { readAccountProfile, updateAccountProfile } from "../src/lib/auth/account-api.ts";
import { readAppCatalog, readModularFeatures, readSkills } from "../src/lib/catalog/catalog-api.ts";
import { readShellApps } from "../src/lib/create-app/create-app-api.ts";
import { createDemoFetch, installDemoFetch, isDemoMode, initialPreviewDevice, previewWidth, uninstallDemoFetch } from "../src/lib/demo/demo-adapter.ts";
import { readChangelog } from "../src/lib/docs/docs-api.ts";
import { createDirectory, deleteFsEntry, listDirectory, readTextFile, writeTextFile } from "../src/lib/files/files-api.ts";
import { copyFsEntry, moveFsEntry, searchFs } from "../src/lib/files/files-ops-api.ts";
import { readDevices, readSession, readStats } from "../src/lib/host-api.ts";
import { readInfraProviders } from "../src/lib/infra/infra-api.ts";
import { readChannels, readIntegrations, testChannel } from "../src/lib/integrations/integrations-api.ts";
import { readPreflight, readUpdateStatus, readLogs, readBackups, readJobs } from "../src/lib/managed-apps/appdeck-api.ts";
import { readManagedApps, readPackages } from "../src/lib/managed-apps/managed-apps-api.ts";
import { readMemoryGraph } from "../src/lib/memory-graph/memory-graph-api.ts";
import { readWorkflowGraphDetails, readWorkflowRunDetailApi } from "../src/lib/workflows/workflow-studio-api.ts";
import { readLocalAgentQueue, readLocalInbox } from "../src/lib/workflows/task-workspace-api.ts";
import { readServiceLogs } from "../src/lib/monitor/services-logs-api.ts";
import { readProcesses } from "../src/lib/monitor/processes-api.ts";
import { readServices, runServiceAction } from "../src/lib/monitor/services-api.ts";
import { readOrganization } from "../src/lib/organization/org-api.ts";
import { readAuditLog, readSoftwareUpdate } from "../src/lib/settings/host-ops-api.ts";
import { readPrefs, savePrefs } from "../src/lib/settings/prefs-api.ts";
import { readWorkflowGraphs, readWorkflowRuns } from "../src/lib/workflows/workflows-api.ts";

const BRIDGE = { surface: "web" as const, apiBaseOrigin: null };
const SIG = () => new AbortController().signal;

test("isDemoMode recognizes ?demo=1, ?demo=true, and demo build mode", () => {
  assert.equal(isDemoMode({ search: "?demo=1" }, "production"), true);
  assert.equal(isDemoMode({ search: "?demo=true" }, "production"), true);
  assert.equal(isDemoMode({ search: "?foo=1&demo=TRUE" }, "production"), true);
  assert.equal(isDemoMode({ search: "" }, "demo"), true);
  assert.equal(isDemoMode({ search: "?demo=0" }, "production"), false);
  assert.equal(isDemoMode({ search: "?demo=false" }, "production"), false);
  assert.equal(isDemoMode({ search: "" }, "production"), false);
});

test("simultaneous first requests share one isolated demo workspace and honor cancellation", async () => {
  let calls = 0;
  const offline = createDemoFetch(async () => { calls++; throw new Error("unexpected host request"); });
  const stop = new AbortController();
  const cancelled = offline("/api/prefs", { method: "POST", body: "{}", signal: stop.signal });
  stop.abort();
  await Promise.all([
    assert.rejects(cancelled, { name: "AbortError" }),
    writeTextFile("/home/demo/one.txt", "one", SIG(), offline, BRIDGE),
    writeTextFile("/home/demo/two.txt", "two", SIG(), offline, BRIDGE),
  ]);
  assert.equal(await readTextFile("/home/demo/one.txt", SIG(), offline, BRIDGE), "one");
  assert.equal(await readTextFile("/home/demo/two.txt", SIG(), offline, BRIDGE), "two");
  assert.equal(calls, 0);
});

test("demo virtual filesystem supports list, read, write, mkdir, copy, move, search, delete, and usage", async () => {
  let networkCalls = 0;
  const baseFetch: typeof fetch = async () => {
    networkCalls++;
    throw new Error("baseFetch must not be called for /api/*");
  };
  const demoFetch = createDemoFetch(baseFetch);

  const home = await listDirectory("~", SIG(), demoFetch, BRIDGE);
  assert.equal(home.path, "/home/demo");
  assert.ok(home.entries.some((e) => e.name === "README.md" && e.kind === "file"));
  assert.ok(home.entries.some((e) => e.name === "projects" && e.kind === "dir"));

  const readme = await readTextFile("/home/demo/README.md", SIG(), demoFetch, BRIDGE);
  assert.match(readme, /MSO Demo Workspace/);

  await createDirectory("/home/demo/scratch", SIG(), demoFetch, BRIDGE);
  await writeTextFile("/home/demo/scratch/hello.txt", "hello offline demo", SIG(), demoFetch, BRIDGE);
  assert.equal(await readTextFile("/home/demo/scratch/hello.txt", SIG(), demoFetch, BRIDGE), "hello offline demo");

  await copyFsEntry("/home/demo/scratch/hello.txt", "/home/demo/scratch/copy.txt", SIG(), demoFetch, BRIDGE);
  assert.equal(await readTextFile("/home/demo/scratch/copy.txt", SIG(), demoFetch, BRIDGE), "hello offline demo");

  await moveFsEntry("/home/demo/scratch/copy.txt", "/home/demo/scratch/moved.txt", SIG(), demoFetch, BRIDGE);
  assert.equal(await readTextFile("/home/demo/scratch/moved.txt", SIG(), demoFetch, BRIDGE), "hello offline demo");
  await assert.rejects(() => readTextFile("/home/demo/scratch/copy.txt", SIG(), demoFetch, BRIDGE));

  const hits = await searchFs("offline demo", "/home/demo/scratch", SIG(), demoFetch, BRIDGE);
  assert.equal(hits.length, 2);

  await deleteFsEntry("/home/demo/scratch", SIG(), demoFetch, BRIDGE);
  await assert.rejects(() => listDirectory("/home/demo/scratch", SIG(), demoFetch, BRIDGE));

  const usageRes = await demoFetch("/api/v1/fs/usage?path=/home/demo");
  const usage = await usageRes.json() as { files: number; bytes: number };
  assert.ok(usage.files >= 4 && usage.bytes > 0);
  assert.equal(networkCalls, 0);
});

test("demo /api/prefs persists only in session memory and stays isolated per instance", async () => {
  let networkCalls = 0;
  const demoA = createDemoFetch(async () => { networkCalls++; throw new Error("unexpected"); });
  const demoB = createDemoFetch(async () => { networkCalls++; throw new Error("unexpected"); });

  const initial = await readPrefs(SIG(), demoA, BRIDGE);
  assert.equal(initial.tweaks?.theme, "system");
  assert.equal(initial.tweaks?.fontScale, 1, "demo uses a multiplier, not a percent");

  await savePrefs(
    {
      tweaks: { theme: "dark", reducedMotion: true, shell: { desktop: "windows", mobile: "android" }, wallpaper: "win11" },
      quicklinks: [{ id: "demo-1", title: "Local Docs", url: "https://example.com/docs" }],
    },
    SIG(),
    demoA,
    BRIDGE,
  );

  const updated = await readPrefs(SIG(), demoA, BRIDGE);
  assert.equal(updated.tweaks?.theme, "dark");
  assert.equal(updated.tweaks?.reducedMotion, true);
  assert.equal(updated.tweaks?.wallpaper, "win11");
  assert.equal(updated.quicklinks?.[0]?.id, "demo-1");

  const fresh = await readPrefs(SIG(), demoB, BRIDGE);
  assert.equal(fresh.tweaks?.theme, "system");
  assert.equal(networkCalls, 0);
});

test("demo fetch satisfies workspace API contracts with zero network calls", async () => {
  let networkCalls = 0;
  const baseFetch: typeof fetch = async (input) => {
    networkCalls++;
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    return new Response(`asset:${url}`, { status: 200 });
  };
  const demoFetch = createDemoFetch(baseFetch);

  const session = await readSession(SIG(), demoFetch, BRIDGE);
  assert.deepEqual(session, {
    authenticated: true,
    deviceId: "demo-visitor",
    deviceLabel: "MSO Interactive Demo",
    role: "owner",
  });

  const stats = await readStats(SIG(), demoFetch, BRIDGE);
  assert.ok(stats.cpu.cores >= 1 && stats.mem.total > 0 && stats.disk.total > 0);

  const devices = await readDevices(SIG(), demoFetch, BRIDGE);
  assert.ok("demo-visitor" in devices.approved);

  const account = await readAccountProfile(SIG(), demoFetch, BRIDGE);
  assert.equal(account.name, "Demo Operator");
  const renamed = await updateAccountProfile({ name: "Visitor" }, SIG(), demoFetch, BRIDGE);
  assert.equal(renamed.name, "Visitor");

  const procs = await readProcesses(SIG(), demoFetch, BRIDGE);
  assert.ok(procs.length >= 2);
  const services = await readServices(SIG(), demoFetch, BRIDGE);
  assert.ok(services.services.length >= 1);
  const stopped = await runServiceAction({ scope: "system", unit: "mso.service", action: "stop" }, SIG(), demoFetch, BRIDGE);
  assert.equal(stopped.active, "inactive");

  const pkgs = await readPackages(SIG(), demoFetch, BRIDGE);
  assert.equal(pkgs.available, true);
  const upd = await readSoftwareUpdate(SIG(), demoFetch, BRIDGE);
  assert.equal(upd.supported, true);
  const audit = await readAuditLog(SIG(), demoFetch, BRIDGE);
  assert.ok(audit.length >= 1);

  const graphs = await readWorkflowGraphs(SIG(), demoFetch, BRIDGE);
  assert.equal(graphs.length, 1);
  const runs = await readWorkflowRuns(SIG(), demoFetch, BRIDGE);
  assert.equal(runs.total, 1);

  const apps = await readManagedApps(SIG(), demoFetch, BRIDGE);
  assert.equal(apps[0]?.id, "n8n");
  const integrations = await readIntegrations(SIG(), demoFetch, BRIDGE);
  assert.ok(integrations.connections.some((c) => c.provider === "convex"));
  const channels = await readChannels(SIG(), demoFetch, BRIDGE);
  assert.equal(channels.channels.length, 1);
  const chTest = await testChannel("ch-demo", SIG(), demoFetch, BRIDGE);
  assert.equal(chTest.ok, true);

  const infra = await readInfraProviders(SIG(), demoFetch, BRIDGE);
  assert.ok(infra.providers.some((p) => p.id === "dokploy"));
  const org = await readOrganization(SIG(), demoFetch, BRIDGE);
  assert.equal(org.chart.units.length, 1);
  const mem = await readMemoryGraph(SIG(), demoFetch, BRIDGE);
  assert.equal(mem.nodes.length, 2);
  const catalog = await readAppCatalog(SIG(), demoFetch, BRIDGE);
  assert.deepEqual(catalog.entries, ["n8n", "t3", "hermes", "openclaw", "9router", "orca"].map(id => ({ kind: "managed", id })));
  const features = await readModularFeatures(SIG(), demoFetch, BRIDGE);
  assert.equal(features.features.length, 1);
  const skills = await readSkills(SIG(), demoFetch, BRIDGE);
  assert.equal(skills.skills.length, 1);
  const vault = await readAgentVault({}, SIG(), demoFetch, BRIDGE);
  assert.equal(vault.state.project.id, "mso-demo");
  const synced = await syncAgentVault(undefined, SIG(), demoFetch, BRIDGE);
  assert.equal(synced.changed, false);
  const groups = await readAgentGroups(SIG(), demoFetch, BRIDGE);
  assert.equal(groups.groups.length, 1);
  const shellApps = await readShellApps(SIG(), demoFetch, BRIDGE);
  assert.equal(shellApps.schemaVersion, 1);
  const changelog = await readChangelog(SIG(), demoFetch, BRIDGE);
  assert.equal(changelog.generated, true);
  const models = await readModels(SIG(), demoFetch, BRIDGE);
  assert.equal(models.length, 1);

  assert.equal((await demoFetch("/api/health")).status, 200);
  assert.equal((await demoFetch("/api/status")).status, 200);
  assert.equal(networkCalls, 0);

  const assetRes = await demoFetch("/wallpapers/aurora.webp");
  assert.equal(await assetRes.text(), "asset:/wallpapers/aurora.webp");
  assert.equal(networkCalls, 1);
});

test("installDemoFetch patches globalThis.fetch idempotently and uninstallDemoFetch restores it", async () => {
  const original = globalThis.fetch;
  try {
    const first = installDemoFetch(async () => { throw new Error("should not reach network"); });
    const second = installDemoFetch();
    assert.equal(first, second);
    assert.equal(globalThis.fetch, first);
    const res = await globalThis.fetch("/api/health");
    assert.equal(res.status, 200);
  } finally {
    uninstallDemoFetch();
  }
  assert.equal(globalThis.fetch, original);
});

test("viewport preview uses available space on a narrow device", () => {
  assert.equal(previewWidth("desktop", 360), 360);
  assert.equal(previewWidth("phone", 320), 320);
  assert.equal(previewWidth("tablet", 390), 390);
  assert.equal(previewWidth("tablet", 1366), 820);
  assert.equal(previewWidth("phone", 1366), 390);
});

test("demo service actions reject unknown units, scopes and actions without changing inventory", async () => {
  const f = createDemoFetch();
  const before = await readServices(SIG(), f, BRIDGE);
  for (const input of [{ scope: "system", unit: "unknown.service" }, { scope: "user", unit: "mso.service" }] as const) {
    await assert.rejects(runServiceAction({ ...input, action: "stop" }, SIG(), f, BRIDGE), { status: 400 });
    assert.deepEqual(await readServices(SIG(), f, BRIDGE), before);
  }
  const body = JSON.stringify({ unit: "mso.service", scope: "system", action: "invalid" });
  assert.equal((await f("/api/v1/sys/services", { method: "POST", body })).status, 400);
  assert.deepEqual(await readServices(SIG(), f, BRIDGE), before);
});

test("demo journal explicitly reports unavailable only for the scoped demo unit", async () => {
  const f = createDemoFetch();
  const logs = await readServiceLogs("system", "mso.service", SIG(), f, BRIDGE);
  assert.equal(logs.available, false);
  assert.deepEqual(logs.entries, []);
  assert.match(logs.diagnostic ?? "", /offline demo/);
  await assert.rejects(readServiceLogs("user", "mso.service", SIG(), f, BRIDGE), { status: 400 });
  await assert.rejects(readServiceLogs("system", "unknown.service", SIG(), f, BRIDGE), { status: 400 });
});

test("workflow summary, detail, graph and local inbox agree in one offline workspace", async () => {
  const demo = installDemoFetch(async () => assert.fail("host access"));
  try {
    const { runs } = await readWorkflowRuns(SIG(), demo, BRIDGE);
    const detail = await readWorkflowRunDetailApi(runs[0]!.id, SIG(), demo, BRIDGE);
    const { nodes, error, ...summary } = detail;
    assert.deepEqual(summary, runs[0]);
    assert.equal(error, null);
    const [graph] = await readWorkflowGraphDetails(SIG(), demo, BRIDGE);
    assert.equal(graph!.id, detail.graphId);
    assert.equal(graph!.revision, detail.graphRevision);
    assert.deepEqual(nodes.map(n => [n.id, n.name, n.type, n.state]),
      graph!.nodes.map(n => [n.id, n.name, n.type, "completed"]));
    assert.deepEqual(nodes[1]?.output, { cpuPercent: 18, cores: 4, simulated: true });
    await assert.rejects(readWorkflowRunDetailApi("other", SIG(), demo, BRIDGE), { status: 404 });
    const agents = await readLocalAgentQueue(SIG());
    const inbox = await readLocalInbox(agents[0]!.id, SIG());
    assert.equal(inbox.length, 1);
    await assert.rejects(readLocalInbox("demo-ops", SIG()), { status: 404 });
  } finally { uninstallDemoFetch(); }
});

test("all six managed entries explain offline limits without granting a dashboard or claiming an update", async () => {
  const f = createDemoFetch(async () => assert.fail("host access"));
  const [app] = await readManagedApps(SIG(), f, BRIDGE);
  assert.deepEqual(app?.supportedActions, []);
  for (const id of ["n8n", "t3", "hermes", "openclaw", "9router", "orca"]) {
    const p = await readPreflight(id, SIG(), f, BRIDGE);
    assert.equal(p.appId, id);
    assert.equal(p.installed, id === app?.id);
    assert.equal(p.ready, false);
    assert.match(p.summary, /Offline demo/);
    const u = await readUpdateStatus(id, SIG(), f, BRIDGE);
    assert.equal(u.currentVersion, id === app?.id ? app!.version : null);
    assert.equal(u.updateAvailable, null);
    assert.deepEqual(u.capabilities, { check: false, apply: false, uninstall: false });
    assert.deepEqual(await readJobs(id, SIG(), f, BRIDGE), []);
    assert.deepEqual(await readBackups(id, SIG(), f, BRIDGE), []);
    assert.equal((await readLogs(id, SIG(), f, BRIDGE)).available, false);
    assert.equal((await f("/api/v1/managed-apps/" + id + "/session")).status, 503);
    assert.equal((await f("/api/v1/managed-apps/" + id + "/update", { method: "POST" })).status, 501);
  }
  assert.equal((await f("/api/v1/managed-apps/opencode/preflight")).status, 404);
});

test("demo settings expose no peer, memory, credential or project operations", async () => {
  const f = createDemoFetch(async () => assert.fail("host access"));
  const peer = await readA2AState(SIG(), f, BRIDGE);
  assert.equal(peer.inbound.enabled, false);
  assert.deepEqual(peer.agents, []);
  assert.deepEqual(peer.inboundTokens, []);
  const mcp = await readMcpStatus(SIG(), f, BRIDGE);
  assert.equal(mcp.enabled, false);
  assert.equal(mcp.toolset.count, 0);
  assert.deepEqual(await readMemories(SIG(), f, BRIDGE), []);
  assert.equal((await readMemoryBackupPreview(SIG(), f, BRIDGE)).files, 0);
  assert.deepEqual((await readMemoryBackupHistory(SIG(), f, BRIDGE)).items, []);
  for (const project of ["@host", "demo-project"]) {
    const snapshot = await readMcpInstallations(project, SIG(), f, BRIDGE);
    assert.equal(snapshot.project, project);
    assert.deepEqual(snapshot.servers, []);
    assert.deepEqual(await inspectProjectMcp(project, SIG(), f, BRIDGE), snapshot);
  }
  const post = async (body: object) => (await f("/api/v1/project-mcp", { method: "POST", body: JSON.stringify(body) })).status;
  assert.equal(await post({ project: "other", action: "inspect" }), 403);
  assert.equal(await post({ project: "@host", action: "inspect", server: "other" }), 501);
  for (const action of ["upsert", "delete", "call"]) assert.equal(await post({ project: "demo-project", action }), 501);
  for (const path of ["/api/v1/a2a", "/api/mcp/tokens", "/api/memory", "/api/v1/sys/memory-backup"]) {
    assert.equal((await f(path, { method: "POST", body: "{}" })).status, 501);
  }
});

test("device links only select supported demo widths and cannot alter the live shell", () => {
  assert.equal(initialPreviewDevice(true, "?demo=1&device=phone&revision=abcd1234"), "phone");
  assert.equal(initialPreviewDevice(true, "?device=tablet"), "tablet");
  assert.equal(initialPreviewDevice(true, "?device=android"), "desktop");
  assert.equal(initialPreviewDevice(false, "?device=phone"), "desktop");
});
