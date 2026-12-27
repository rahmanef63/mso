import { test } from "node:test";
import assert from "node:assert/strict";
import { createAssistantController } from "../src/lib/assistant/assistant-controller.ts";

// Independent Composer picker audit. A model chosen in the picker is local
// composer state; closing the surface without sending must not write a committed
// setting. Reopening starts from the committed/default model again.
//
// v1's quick control saved on select; v2 keeps the picker ephemeral, so this
// test pins the isolation (no config mutation on select/close) rather than a
// persistence claim.

const MODELS = [
  { ref: "provider-a/model-a", provider: "provider-a", id: "model-a", name: "Model A" },
  { ref: "provider-b/model-b", provider: "provider-b", id: "model-b", name: "Model B" },
];

function harness() {
  const calls: { method: string; url: string }[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    calls.push({ method: String(init?.method ?? "GET"), url: String(input) });
    if (String(input) === "/api/config") return Response.json({ provider: "provider-a",
      providers: MODELS.map(m => ({ id: m.provider, hasKey: true, alfa: { status: "verified", revision: "a".repeat(64), expiresAt: Date.now() + 120_000, disabled: [], models: [m.id] } })) });
    const provider = new URL(String(input), "https://example.invalid").searchParams.get("provider");
    if (provider) return Response.json({ models: MODELS.filter(m => m.provider === provider) });
    return Response.json({ error: "unexpected endpoint" }, { status: 404 });
  };
  return { calls, fetcher };
}

test("a picker selection is not committed on close and reopen starts from the committed model", async () => {
  const first = harness();
  const picker = createAssistantController(() => {}, { fetcher: first.fetcher, initialModel: "" });
  await picker.loadModels();
  assert.equal(picker.getState().selectedModel, "provider-a/model-a");

  picker.selectModel("provider-b/model-b");
  assert.equal(picker.getState().selectedModel, "provider-b/model-b");
  picker.dispose();

  // Reopen with the committed model the host would pass in.
  const second = harness();
  const reopened = createAssistantController(() => {}, { fetcher: second.fetcher, initialModel: "provider-a/model-a" });
  await reopened.loadModels();
  assert.equal(reopened.getState().selectedModel, "provider-a/model-a");
  reopened.dispose();

  // One masked config read, no provider catalog calls or writes.
  const reads = [{ method: "GET", url: "/api/config" }];
  assert.deepEqual(first.calls, reads);
  assert.deepEqual(second.calls, reads);
});
