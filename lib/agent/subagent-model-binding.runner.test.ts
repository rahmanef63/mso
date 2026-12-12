import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Ordering guarantee, at the seam that matters: an exact model request must be
 * verified before `prepareSelectedModel` runs. If it were not, an unavailable id
 * would reach a provider (or silently fall back to the session default) instead
 * of failing closed.
 *
 * Every external edge is mocked, so these cases touch no config, network, or
 * credential store.
 */

const prepareSelectedModel = vi.fn();
const runBoundedAgent = vi.fn();
const getAgentSession = vi.fn();
const readConfig = vi.fn();
const readOAuthBundle = vi.fn();
const codexModels = vi.fn();

vi.mock("@/lib/ai/selected-model-stream", () => ({
  prepareSelectedModel: (...args: unknown[]) => prepareSelectedModel(...args),
}));
vi.mock("./bounded-runner", () => ({
  runBoundedAgent: (...args: unknown[]) => runBoundedAgent(...args),
}));
vi.mock("./session-store", () => ({
  getAgentSession: (...args: unknown[]) => getAgentSession(...args),
}));
vi.mock("@/lib/config/store", () => ({
  readConfig: (...args: unknown[]) => readConfig(...args),
  readOAuthBundle: (...args: unknown[]) => readOAuthBundle(...args),
  safeProviderId: (value: string) => {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value)) throw new Error("invalid provider id");
    return value;
  },
  safeModelId: (value: string) => {
    if (!/^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,199}$/.test(value)) throw new Error("invalid model id");
    return value;
  },
}));
vi.mock("@/lib/ai/oauth/codex", () => ({
  codexModels: (...args: unknown[]) => codexModels(...args),
}));

const { runSessionSubagent } = await import("./subagent-runner");

const capabilityRuntime = { list: () => [] } as never;
const authority = { principal: "owner", scope: "read", capabilities: capabilityRuntime, sessionId: "s1" } as never;

function input(extra: Record<string, unknown> = {}) {
  return {
    principal: "owner",
    parentSessionId: "s1",
    objective: "review the change",
    capabilities: capabilityRuntime,
    authority,
    ...extra,
  } as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  getAgentSession.mockResolvedValue({ cwd: "/tmp/workspace", principal: "owner" });
  prepareSelectedModel.mockResolvedValue({ kind: "codex", provider: "openai-codex", model: "session-default", bundle: {} });
  runBoundedAgent.mockResolvedValue({ status: "completed", text: "done", rounds: 1, toolCalls: [] });
  readConfig.mockResolvedValue({ provider: "openai-codex", model: "session-default", customProviders: {} });
  readOAuthBundle.mockResolvedValue({ access: "synthetic" });
  codexModels.mockResolvedValue(["gpt-6.1-sol", "gpt-6.3-astra"]);
});

describe("runSessionSubagent — no model requested keeps the existing default path", () => {
  it("prepares the session model exactly as before", async () => {
    const result = await runSessionSubagent(input());
    expect(prepareSelectedModel).toHaveBeenCalledTimes(1);
    // Called with no binding argument at all: the pre-existing behaviour.
    expect(prepareSelectedModel.mock.calls[0][0]).toBeUndefined();
    expect(result.status).toBe("completed");
  });

  it("never reads provider config or entitlement when no model was asked for", async () => {
    await runSessionSubagent(input());
    expect(readOAuthBundle).not.toHaveBeenCalled();
    expect(codexModels).not.toHaveBeenCalled();
    expect(readConfig).not.toHaveBeenCalled();
  });
});

describe("runSessionSubagent — invalid requests fail before any model call", () => {
  it("refuses a model id the account does not offer, without calling the model stream", async () => {
    codexModels.mockResolvedValue(["gpt-6.1-sol"]);
    await expect(
      runSessionSubagent(input({ model: "gpt-6.3-astra", modelProvider: "openai-codex" }))
    ).rejects.toMatchObject({ code: "unknown_model:openai-codex:gpt-6.3-astra" });

    expect(prepareSelectedModel).not.toHaveBeenCalled();
    expect(runBoundedAgent).not.toHaveBeenCalled();
  });

  it("refuses half a binding without calling the model stream", async () => {
    await expect(runSessionSubagent(input({ model: "gpt-6.3-astra" }))).rejects.toMatchObject({
      code: "model_binding_incomplete",
    });
    expect(prepareSelectedModel).not.toHaveBeenCalled();
  });

  it("refuses an unlinked account without calling the model stream", async () => {
    readOAuthBundle.mockResolvedValue(null);
    await expect(
      runSessionSubagent(input({ model: "gpt-6.3-astra", modelProvider: "openai-codex" }))
    ).rejects.toMatchObject({ code: "model_binding_unavailable:openai-codex:no_oauth_account" });
    expect(prepareSelectedModel).not.toHaveBeenCalled();
  });

  it("refuses a malformed pair passed straight to the runner, keeping the resolver layer honest", async () => {
    // Defence in depth: the tool boundary rejects these first, but the runner must
    // not become a hole if it is ever called by another path.
    for (const bad of [
      { model: 42, modelProvider: 42 },
      { model: "  ", modelProvider: "  " },
      { model: null, modelProvider: null },
    ]) {
      await expect(runSessionSubagent(input(bad))).rejects.toMatchObject({ code: "invalid_model_binding" });
    }
    expect(prepareSelectedModel).not.toHaveBeenCalled();
    expect(runBoundedAgent).not.toHaveBeenCalled();
  });

  it("never substitutes the session default when the request is refused", async () => {
    readOAuthBundle.mockResolvedValue(null);
    await expect(
      runSessionSubagent(input({ model: "gpt-6.3-astra", modelProvider: "openai-codex" }))
    ).rejects.toBeDefined();
    // A silent fallback would show up here as a prepare call; there is none.
    expect(prepareSelectedModel).not.toHaveBeenCalled();
  });
});

describe("runSessionSubagent — a verified request reaches the model stream unaliased", () => {
  it("passes the exact provider/model the caller named", async () => {
    await runSessionSubagent(input({ model: "gpt-6.3-astra", modelProvider: "openai-codex" }));
    expect(prepareSelectedModel).toHaveBeenCalledTimes(1);
    expect(prepareSelectedModel.mock.calls[0][0]).toEqual({ provider: "openai-codex", model: "gpt-6.3-astra" });
  });

  it("verifies against the caller's own account list before preparing", async () => {
    await runSessionSubagent(input({ model: "gpt-6.3-astra", modelProvider: "openai-codex" }));
    expect(codexModels).toHaveBeenCalledTimes(1);
    expect(codexModels.mock.calls[0][0]).toEqual({ access: "synthetic" });
  });
});
