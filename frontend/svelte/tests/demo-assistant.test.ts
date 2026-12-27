import assert from "node:assert/strict";
import { test } from "node:test";
import { createAssistantController } from "../src/lib/assistant/assistant-controller.ts";
import { workspaceAgents } from "../src/lib/assistant/assistant-observations.ts";
import { loadThreadById } from "../src/lib/assistant/assistant-threads-api.ts";
import { toWireHistory } from "../src/lib/assistant/assistant-thread-identity.ts";
import { roomRecipients } from "../src/lib/assistant/room-delivery.ts";
import { demoAssistantGet } from "../src/lib/demo/demo-assistant.ts";
import { createDemoFetch } from "../src/lib/demo/demo-adapter.ts";
import { readAiConfig, saveAiConfig } from "../src/lib/settings/settings-ai-api.ts";

const url = (path: string) => new URL(path, "http://demo.local");
const bridge = { surface: "web" as const, apiBaseOrigin: null };

function read(path: string) {
  const response = demoAssistantGet(url(path));
  assert.ok(response, path);
  assert.equal(response.headers.get("cache-control"), "no-store");
  return response;
}

test("Assistant and Settings use one offline catalog without granting execution or peer access", async (t) => {
  const catalog = createDemoFetch(async () => assert.fail("Unexpected host request"));
  const fetcher: typeof fetch = async (input, init) => {
    assert.equal(init?.method ?? "GET", "GET");
    return catalog(input, init);
  };
  const ctrl = createAssistantController(() => {}, { fetcher, bridge });
  t.after(ctrl.dispose);
  await Promise.all([ctrl.loadWorkspace(), ctrl.loadModels()]);
  const view = ctrl.getState();
  const settings = await readAiConfig(new AbortController().signal, fetcher, bridge);
  assert.equal(settings.hasApiKey, false);
  assert.equal(settings.apiKeyMasked, "");
  assert.equal(settings.providers[0]?.hasKey, false);
  assert.equal(view.selectedModel, "demo/alfa");
  assert.equal(view.models[0]?.ref, view.selectedModel);
  assert.equal(view.selectedModel, `${settings.provider}/${settings.model}`);
  assert.equal(view.cockpit?.model?.model, settings.model);
  assert.equal(view.profiles[0]?.model.model, settings.model);
  assert.equal(view.cockpit?.activeSessions, 1);
  assert.equal(view.sessions[0]?.id, "demo-ops");
  assert.deepEqual(view.tools.map(t => t.name), view.profiles[0]?.tools);
  assert.equal(view.toolsScope, "read");
  assert.deepEqual(workspaceAgents(view).map(row => row.state), ["Disabled"]);
  for (const status of [view.threadsStatus, view.profilesStatus, view.sessionsStatus, view.toolsStatus,
    view.peersStatus, view.localAgentsStatus]) assert.equal(status, "ready");
  const recipients = roomRecipients(view);
  assert.equal(recipients.find(row => row.kind === "peer")?.disabledReason, "No paired peers");
  const agent = recipients.find(row => row.kind === "agent");
  assert.ok(agent?.disabledReason);
  assert.equal(ctrl.submit({ recipient: agent, requestId: "test", text: "Preview", confirmed: true }), false);
  assert.equal(view.threads.length, 1);
  await ctrl.selectThread(view.threads[0]!.id);
  assert.match(ctrl.getState().messages[1]?.text ?? "", /sample conversation/);
});

test("thread summaries open deterministic records, missing IDs never select a different conversation", async () => {
  const { threads } = await read("/api/threads").json();
  assert.deepEqual(Object.keys(threads[0]).sort(), ["createdAt", "id", "title", "updatedAt"]);
  const fetcher: typeof fetch = async input => read(String(input));
  const signal = new AbortController().signal;
  const thread = await loadThreadById(threads[0].id, signal, fetcher, bridge);
  assert.ok(thread);
  assert.equal(thread.title, threads[0].title);
  assert.deepEqual(thread.history, toWireHistory(thread.messages));
  assert.equal(thread.messages.length, 2);
  thread.messages[0]!.text = "mutated";
  const fresh = await loadThreadById(threads[0].id, signal, fetcher, bridge);
  assert.notEqual(fresh?.messages[0]?.text, "mutated");
  assert.equal(await loadThreadById("missing", signal, fetcher, bridge), null);
  assert.equal(read("/api/threads?id=missing").status, 404);
  assert.deepEqual(await read("/api/threads?id=").json(), { threads });
});

test("project searches, session variants and unsupported routes stay distinct", async () => {
  const sessions = "/api/v1/agent-sessions";
  const cockpit = "/api/v1/alfa/cockpit";
  assert.equal(demoAssistantGet(url(sessions + "?view=resources")), undefined);
  assert.equal(demoAssistantGet(url("/api/v1/agent-profiles/run")), undefined);
  assert.equal(demoAssistantGet(url("/api/threads/extra")), undefined);
  assert.equal((await read(sessions + "?limit=0").json()).sessions.length, 1);
  for (const [query, status] of [
    ["id=unknown", 404], ["ref=missing", 404], ["view=graph", 404], ["view=artifact", 400],
    ["view=artifact&id=demo-ops&action_ref=unknown", 404], ["view=monitor", 501],
    ["view=jev-preservation", 501], ["id=demo-ops", 501], ["view=unsupported", 501],
  ] as const) {
    const response = read(sessions + "?" + query);
    assert.equal(response.status, status, query);
    assert.equal(typeof (await response.json()).error, "string");
  }
  const search = await read(cockpit + "?q=absent").json();
  assert.deepEqual(Object.keys(search), ["projects"]);
  assert.deepEqual(search.projects.rows, []);
  assert.deepEqual(await read(cockpit + "?view=projects").json(), search);
  assert.equal(read(cockpit + "?project=missing").status, 404);
  assert.deepEqual(await read("/api/v1/alfa/peers").json(), { peers: [] });
});

test("AI Models off/on is scoped to this offline workspace and blocks stale sends", async t => {
  const offline = createDemoFetch(async () => assert.fail("host request"));
  const other = createDemoFetch(async () => assert.fail("host request"));
  const ctrl = createAssistantController(() => {}, { fetcher: offline, bridge });
  t.after(ctrl.dispose);
  const signal = new AbortController().signal;
  const toggle = (enabled: boolean) =>
    saveAiConfig({ alfaModel: { ref: "demo/alfa", enabled, revision: "offline" } }, signal, offline, bridge);
  await ctrl.loadModels();
  assert.equal(ctrl.getState().selectedModel, "demo/alfa");
  await toggle(false);
  await ctrl.loadModels();
  assert.deepEqual(ctrl.getState().models, []);
  assert.deepEqual((await readAiConfig(signal, offline, bridge)).disabledAlfaModels, ["demo/alfa"]);
  assert.deepEqual((await readAiConfig(signal, other, bridge)).disabledAlfaModels, []);
  const stale = await offline("/api/assistant", { method: "POST", body: JSON.stringify({ model: "demo/alfa" }) });
  assert.equal(stale.status, 403);
  const body = JSON.stringify({ alfaModel: { ref: "demo/alfa", enabled: true }, model: "other" });
  assert.equal((await offline("/api/config", { method: "POST", body })).status, 501);
  await toggle(true);
  await ctrl.loadModels();
  assert.deepEqual(ctrl.getState().models.map(m => m.ref), ["demo/alfa"]);
});
