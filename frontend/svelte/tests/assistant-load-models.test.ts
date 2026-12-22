import { test } from "node:test";
import assert from "node:assert/strict";
import { createAssistantController } from "../src/lib/assistant/assistant-controller.ts";

test("loadModels never silently replaces a saved model the refreshed catalog no longer lists", async () => {
  // Provider switch: the saved ref belongs to the provider the owner just left.
  // v1 kept the saved choice and surfaced it (model-quick-control.tsx), it never
  // rewrote it, because a rewrite only becomes visible now that the route honours
  // `body.model` (the pre-fix route ignored it, so this was silent and harmless).
  const fetcher: typeof fetch = async () =>
    Response.json({ models: [{ ref: "openai/gpt-4o", provider: "openai", id: "gpt-4o", name: "GPT-4o" }] });
  const ctrl = createAssistantController(() => {}, { fetcher, initialModel: "anthropic/claude-opus-4-8" });
  await ctrl.loadModels();
  assert.equal(ctrl.getState().selectedModel, "anthropic/claude-opus-4-8");
  assert.equal(ctrl.getState().models.length, 1);
  ctrl.dispose();
});

test("loadModels upgrades a bare model id to its ref, and defaults only when nothing is selected", async () => {
  const fetcher: typeof fetch = async () =>
    Response.json({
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
  const fetcher: typeof fetch = async () =>
    Response.json({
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
  const fetcher: typeof fetch = async () => {
    if (fail) {
      fail = false;
      throw new Error("synthetic catalog outage");
    }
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
    providers: [{ id: "anthropic", kind: "builtin", hasKey: true }, { id: "my-box", kind: "custom", hasKey: false }],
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
