import { test } from "node:test";
import assert from "node:assert/strict";
import { createAssistantController } from "../src/lib/assistant/assistant-controller.ts";

const proof = (models: string[], disabled: string[] = [], revision = "a".repeat(64)) =>
  ({ models, disabled, revision, status: "verified", expiresAt: Date.now() + 120_000 });

test("loadModels never silently replaces a saved model the refreshed catalog no longer lists", async () => {
  // Provider switch: the saved ref belongs to the provider the owner just left.
  // v1 kept the saved choice and surfaced it (model-quick-control.tsx), it never
  // rewrote it, because a rewrite only becomes visible now that the route honours
  // `body.model` (the pre-fix route ignored it, so this was silent and harmless).
  const fetcher: typeof fetch = async input => String(input) === "/api/config"
    ? Response.json({ provider: "openai", model: "gpt-4o", providers: [{ id: "openai", hasKey: true, alfa: proof(["gpt-4o"]) }] })
    : Response.json({ models: [{ ref: "openai/gpt-4o", provider: "openai", id: "gpt-4o", name: "GPT-4o" }] });
  const ctrl = createAssistantController(() => {}, { fetcher, initialModel: "anthropic/claude-opus-4-8" });
  await ctrl.loadModels();
  assert.equal(ctrl.getState().selectedModel, "anthropic/claude-opus-4-8");
  assert.equal(ctrl.getState().models.length, 1);
  ctrl.dispose();
});

test("loadModels upgrades a bare model id to its ref, and defaults only when nothing is selected", async () => {
  const fetcher: typeof fetch = async input => String(input) === "/api/config"
    ? Response.json({ provider: "openai", model: "gpt-4o", providers: [{ id: "openai", hasKey: true, alfa: proof(["gpt-4o", "gpt-4o-mini"]) }] })
    : Response.json({
      models: [
        { ref: "openai/gpt-4o", provider: "openai", id: "gpt-4o", name: "GPT-4o" },
        { ref: "openai/gpt-4o-mini", provider: "openai", id: "gpt-4o-mini", name: "GPT-4o mini" },
      ],
    });
  const legacy = createAssistantController(() => {}, { fetcher, initialModel: "gpt-4o-mini" });
  await legacy.loadModels();
  assert.equal(legacy.getState().selectedModel, "openai/gpt-4o-mini");
  legacy.dispose();

  const empty = createAssistantController(() => {}, { fetcher, initialModel: "" });
  await empty.loadModels();
  assert.equal(empty.getState().selectedModel, "openai/gpt-4o");
  empty.dispose();
});

test("loadModels leaves a bare id alone when two providers expose it, instead of redirecting", async () => {
  // No evidence which provider the owner meant, so the saved value is kept as-is:
  // the route answers an explicit invalid_model_binding instead of silently
  // streaming through whichever provider happened to be listed first.
  const fetcher: typeof fetch = async input => String(input) === "/api/config"
    ? Response.json({ provider: "openai", model: "gpt-4o", providers: [{ id: "openai", hasKey: true, alfa: proof(["gpt-4o"]) }, { id: "azure", hasKey: true, alfa: proof(["gpt-4o"]) }] })
    : Response.json({
      models: [
        { ref: "openai/gpt-4o", provider: "openai", id: "gpt-4o", name: "GPT-4o" },
        { ref: "azure/gpt-4o", provider: "azure", id: "gpt-4o", name: "GPT-4o" },
      ],
    });
  const ctrl = createAssistantController(() => {}, { fetcher, initialModel: "gpt-4o" });
  await ctrl.loadModels();
  assert.equal(ctrl.getState().selectedModel, "gpt-4o");
  ctrl.dispose();
});

test("loadModels clears the catalog error once a retry succeeds", async () => {
  let fail = true;
  const fetcher: typeof fetch = async input => {
    if (fail) {
      fail = false;
      throw new Error("synthetic catalog outage");
    }
    if (String(input) === "/api/config") return Response.json({ provider: "openai", model: "gpt-4o", providers: [{ id: "openai", hasKey: true, alfa: proof(["gpt-4o"]) }] });
    return Response.json({ models: [{ ref: "openai/gpt-4o", provider: "openai", id: "gpt-4o", name: "GPT-4o" }] });
  };
  const ctrl = createAssistantController(() => {}, { fetcher });
  await ctrl.loadModels();
  assert.match(ctrl.getState().error ?? "", /Could not load models/);
  await ctrl.loadModels();
  assert.equal(ctrl.getState().error, null);
  assert.equal(ctrl.getState().selectedModel, "openai/gpt-4o");
  ctrl.dispose();
});

const catalog: Record<string, string[]> = { anthropic: ["claude-sonnet"], aaa: ["first-in-catalog"], "my-box": ["llama"] };
const rows = (provider: string) => catalog[provider]!.map((id) => ({ ref: `${provider}/${id}`, provider, id, name: id }));
const hostFetcher = (config: unknown): typeof fetch => async (input) => {
  const url = new URL(String(input), "http://host.test");
  if (url.pathname === "/api/config") return Response.json(config);
  const provider = url.searchParams.get("provider");
  return Response.json({ models: provider ? rows(provider) : ["aaa", "anthropic", "my-box"].flatMap(rows) });
};

test("a new chat starts on the model the host is configured with, not the first catalog entry", async () => {
  const ctrl = createAssistantController(() => {}, { fetcher: hostFetcher({
    provider: "anthropic", model: "claude-sonnet", hasApiKey: true,
    providers: [{ id: "anthropic", kind: "builtin", hasKey: true, alfa: proof(["claude-sonnet"]) }, { id: "my-box", kind: "custom", hasKey: true, alfa: proof(["llama"]) }],
  }) });
  await ctrl.loadModels();
  assert.equal(ctrl.getState().selectedModel, "anthropic/claude-sonnet");
  assert.deepEqual(ctrl.getState().models.map((m) => m.ref), ["anthropic/claude-sonnet", "my-box/llama"]);
  assert.equal(ctrl.getState().providerReady, true);
  ctrl.dispose();
});

test("a host with no connected provider reports it instead of preselecting an unusable model", async () => {
  const ctrl = createAssistantController(() => {}, { fetcher: hostFetcher({
    provider: "anthropic", model: "claude-sonnet", hasApiKey: false, providers: [],
  }) });
  await ctrl.loadModels();
  assert.equal(ctrl.getState().providerReady, false);
  assert.equal(ctrl.getState().selectedModel, "");
  ctrl.dispose();
});

test("unverified settings never request the global catalog", async () => {
  for (const config of [null, { provider: "aaa", providers: [], disabledAlfaModels: {} }]) {
    const requests: string[] = [];
    const ctrl = createAssistantController(() => {}, { fetcher: async input => {
      requests.push(String(input));
      return config ? Response.json(config) : new Response(null, { status: 403 });
    } });
    await ctrl.loadModels();
    assert.deepEqual(requests, ["/api/config"]);
    assert.deepEqual(ctrl.getState().models, []);
    assert.ok(ctrl.getState().error);
    ctrl.dispose();
  }
});

test("discard unconfigured, mismatched, hidden and duplicate rows without a silent provider switch", async () => {
  const requests: string[] = [];
  const ref = "openrouter/anthropic/claude-sonnet";
  const row = { id: "anthropic/claude-sonnet", provider: "openrouter", ref, name: "Sonnet" };
  const ctrl = createAssistantController(() => {}, { fetcher: async input => {
    requests.push(String(input));
    if (String(input) === "/api/config") return Response.json({
      provider: "anthropic", model: "claude-sonnet", disabledAlfaModels: ["anthropic/claude-sonnet"],
      providers: [
        { id: "anthropic", hasKey: true, alfa: proof(["claude-sonnet"], ["claude-sonnet"]) },
        { id: "openrouter", hasKey: true, alfa: proof([row.id, row.id]) },
        { id: "dup", hasKey: true, alfa: proof(["one"]) }, { id: "dup", hasKey: true, alfa: proof(["two"]) },
        { id: "malformed", hasKey: true, alfa: proof(["bad model"]) },
        { id: "my-box", kind: "custom", hasKey: false, alfa: proof(["llama"]) },
        { id: "unknown", hasKey: "false" }, { id: "demo", hasKey: false },
      ],
    });
    if (String(input).endsWith("=anthropic")) return Response.json({ models: rows("anthropic") });
    return Response.json({ models: [row, row, { ...row, ref: "openrouter/other" },
      { ...row, id: "bad model", ref: "openrouter/bad model" }, ...rows("my-box")] });
  } });
  await ctrl.loadModels();
  assert.deepEqual(requests, ["/api/config"]);
  assert.deepEqual(ctrl.getState().models.map(m => m.ref), [ref]);
  assert.equal(ctrl.getState().selectedModel, "");
  ctrl.selectModel(ref);
  assert.equal(ctrl.getState().selectedModel, ref);
  ctrl.dispose();
});

test("do not redirect a disconnected default to a different configured provider", async () => {
  const ctrl = createAssistantController(() => {}, { fetcher: hostFetcher({
    provider: "anthropic", model: "claude-sonnet",
    providers: [{ id: "my-box", kind: "custom", hasKey: true, alfa: proof(["llama"]) }],
  }) });
  await ctrl.loadModels();
  assert.equal(ctrl.getState().selectedModel, "");
  assert.deepEqual(ctrl.getState().models.map(m => m.ref), ["my-box/llama"]);
  await ctrl.sendMessage("Keep this draft");
  assert.equal(ctrl.getState().messages.length, 0);
  assert.match(ctrl.getState().error ?? "", /Choose an available model/);
  ctrl.dispose();
});

test("configured credentials, public catalogs, unknown status and expired proofs cannot populate Alfa", async () => {
  const valid = proof(["gpt-4o"]);
  for (const alfa of [undefined, { ...valid, status: "unknown" }, { ...valid, revision: "" },
    { ...valid, expiresAt: Date.now() - 1 }, { ...valid, disabled: "all" }, { ...valid, status: "sample", revision: "offline" }]) {
    const ctrl = createAssistantController(() => {}, { fetcher: async input => {
      assert.equal(String(input), "/api/config");
      return Response.json({ provider: "openai", providers: [{ id: "openai", hasKey: true, models: ["gpt-4o"], alfa }] });
    } });
    await ctrl.loadModels();
    assert.deepEqual(ctrl.getState().models, []);
    assert.equal(ctrl.getState().providerReady, false);
    ctrl.dispose();
  }
});

test("switching account on the same model requires a choice and sends the new revision once", async () => {
  let revision = "a".repeat(64);
  const calls: string[] = [];
  const ctrl = createAssistantController(() => {}, { fetcher: async (url, init) => {
    if (String(url) === "/api/config") return Response.json({ provider: "openai", model: "gpt-4o",
      providers: [{ id: "openai", hasKey: true, alfa: proof(["gpt-4o"], [], revision) }] });
    assert.equal(String(url), "/api/assistant");
    calls.push(JSON.parse(String(init?.body)).modelRevision);
    return Response.json({ error: "model_disabled" }, { status: 403 });
  } });
  await ctrl.loadModels();
  assert.equal(ctrl.getState().selectedModel, "openai/gpt-4o");
  revision = "b".repeat(64);
  await ctrl.loadModels();
  await ctrl.loadModels();
  assert.equal(ctrl.getState().selectedModel, "");
  await ctrl.sendMessage("Must not send");
  assert.deepEqual(calls, []);
  ctrl.selectModel("openai/gpt-4o");
  await ctrl.sendMessage("Allowed choice");
  assert.deepEqual(calls, [revision]);
  ctrl.dispose();
});
