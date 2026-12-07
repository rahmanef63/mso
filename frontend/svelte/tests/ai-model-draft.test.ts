import { test } from "node:test";
import assert from "node:assert/strict";
import { draftModelForProvider } from "../src/lib/settings/ai-model-draft.ts";

// Settings -> AI provider select edits a draft. Choosing another provider must
// not mutate the committed config; canceling/reopening calls this again with the
// original cfg and must return the stored model.

const cfg = Object.freeze({ provider: "anthropic", model: "claude-opus-4-8" });
const providers = [
  { id: "custom-a", models: ["custom-first", "custom-second"] },
];
const catalog = [
  { id: "openai", recommendedFreeModel: "gpt-4o-mini" },
  { id: "anthropic" },
];

test("reopening with the stored provider returns the committed model", () => {
  assert.equal(draftModelForProvider(cfg, providers, catalog, "anthropic"), "claude-opus-4-8");
});

test("another provider gets a draft suggestion without touching stored cfg", () => {
  const before = JSON.stringify(cfg);
  assert.equal(draftModelForProvider(cfg, providers, catalog, "custom-a"), "custom-first");
  assert.equal(draftModelForProvider(cfg, providers, catalog, "openai"), "gpt-4o-mini");
  assert.equal(draftModelForProvider(cfg, providers, catalog, "unknown"), "");
  assert.equal(JSON.stringify(cfg), before, "cfg must stay untouched");
});

test("a provider with no models and no catalog row yields an empty draft", () => {
  assert.equal(draftModelForProvider(null, [], [], "missing"), "");
  assert.equal(draftModelForProvider(null, [], [], ""), "");
});

test("canceling after drafting another provider reopens on the stored model", () => {
  const draft = draftModelForProvider(cfg, providers, catalog, "openai");
  assert.equal(draft, "gpt-4o-mini");
  // Cancel = discard the draft; reopen calls again with the same committed cfg.
  assert.equal(draftModelForProvider(cfg, providers, catalog, "anthropic"), "claude-opus-4-8");
});
