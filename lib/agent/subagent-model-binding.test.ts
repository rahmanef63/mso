import { describe, expect, it, vi } from "vitest";
import {
  SubagentModelBindingError,
  resolveExplicitModelBinding,
  type ModelBindingDeps,
} from "./subagent-model-binding";

/** Every dep is injected, so these tests never touch config, network or credentials. */
function deps(overrides: Partial<ModelBindingDeps> = {}): ModelBindingDeps {
  return {
    readCustomProviders: async () => ({}),
    readOAuthBundle: async () => null,
    listCodexModels: async () => [],
    ...overrides,
  };
}

async function expectCode(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toBeInstanceOf(SubagentModelBindingError);
  await expect(promise).rejects.toMatchObject({ code });
}

describe("resolveExplicitModelBinding — omission keeps the old behaviour", () => {
  it("returns undefined when the caller names neither field", async () => {
    expect(await resolveExplicitModelBinding({}, deps())).toBeUndefined();
  });

  it("treats a blank or whitespace request as malformed, never as omission", async () => {
    // Absence is `undefined` only. A caller that sent an empty string asked for a
    // model and must not silently receive the session default.
    await expectCode(resolveExplicitModelBinding({ model: "", provider: "" }, deps()), "invalid_model_binding");
    await expectCode(resolveExplicitModelBinding({ model: "   ", provider: "  " }, deps()), "invalid_model_binding");
    await expectCode(resolveExplicitModelBinding({ model: "", provider: "openai-codex" }, deps()), "invalid_model_binding");
    await expectCode(resolveExplicitModelBinding({ model: "gpt-6.3-astra", provider: "  " }, deps()), "invalid_model_binding");
  });

  it("treats an explicitly supplied null as malformed, not as omission", async () => {
    await expectCode(resolveExplicitModelBinding({ model: null, provider: null }, deps()), "invalid_model_binding");
    await expectCode(resolveExplicitModelBinding({ model: null, provider: "openai-codex" }, deps()), "invalid_model_binding");
  });

  it("does not consult any provider when both supplied fields are malformed", async () => {
    const readOAuthBundle = vi.fn(async () => null);
    const listCodexModels = vi.fn(async () => ["x"]);
    const readCustomProviders = vi.fn(async () => ({}));
    await expect(
      resolveExplicitModelBinding({ model: 42, provider: 42 }, { readCustomProviders, readOAuthBundle, listCodexModels })
    ).rejects.toBeDefined();
    expect(readOAuthBundle).not.toHaveBeenCalled();
    expect(listCodexModels).not.toHaveBeenCalled();
    expect(readCustomProviders).not.toHaveBeenCalled();
  });

  it("does not consult any provider when nothing was requested", async () => {
    const readOAuthBundle = vi.fn(async () => null);
    const listCodexModels = vi.fn(async () => ["x"]);
    const readCustomProviders = vi.fn(async () => ({}));
    await resolveExplicitModelBinding({}, { readCustomProviders, readOAuthBundle, listCodexModels });
    expect(readOAuthBundle).not.toHaveBeenCalled();
    expect(listCodexModels).not.toHaveBeenCalled();
    expect(readCustomProviders).not.toHaveBeenCalled();
  });
});

describe("resolveExplicitModelBinding — rejects a mismatched or malformed request", () => {
  it("refuses a model without a provider instead of guessing one", async () => {
    await expectCode(resolveExplicitModelBinding({ model: "gpt-6.3-astra" }, deps()), "model_binding_incomplete");
  });

  it("refuses a provider without a model", async () => {
    await expectCode(resolveExplicitModelBinding({ provider: "openai-codex" }, deps()), "model_binding_incomplete");
  });

  it("refuses a non-string binding", async () => {
    await expectCode(resolveExplicitModelBinding({ model: 42, provider: "openai-codex" }, deps()), "invalid_model_binding");
  });

  it("refuses a model id that a provider request could smuggle into a path or body", async () => {
    for (const model of ["../etc/passwd", "model with space", "model\nnewline", "-leading-dash"]) {
      await expectCode(
        resolveExplicitModelBinding({ model, provider: "openai-codex" }, deps()),
        "invalid_model_binding"
      );
    }
  });

  it("refuses a malformed provider id", async () => {
    await expectCode(
      resolveExplicitModelBinding({ model: "gpt-6.3-astra", provider: "bad/provider" }, deps()),
      "invalid_model_binding"
    );
  });
});

describe("resolveExplicitModelBinding — openai-codex verifies against the account's own list", () => {
  const bundle = { access: "synthetic" };

  it("accepts an id the authenticated account actually lists", async () => {
    const result = await resolveExplicitModelBinding(
      { model: "gpt-6.3-astra", provider: "openai-codex" },
      deps({ readOAuthBundle: async () => bundle, listCodexModels: async () => ["gpt-6.3-astra", "other"] })
    );
    expect(result).toEqual({ provider: "openai-codex", model: "gpt-6.3-astra" });
  });

  it("reports a missing linked account rather than pretending the model is bad", async () => {
    await expectCode(
      resolveExplicitModelBinding({ model: "gpt-6.3-astra", provider: "openai-codex" }, deps({ readOAuthBundle: async () => null })),
      "model_binding_unavailable:openai-codex:no_oauth_account"
    );
  });

  it("reports an empty/unreachable model list as unverifiable, not as unknown", async () => {
    await expectCode(
      resolveExplicitModelBinding(
        { model: "gpt-6.3-astra", provider: "openai-codex" },
        deps({ readOAuthBundle: async () => bundle, listCodexModels: async () => [] })
      ),
      "model_unverifiable:openai-codex:no_model_list"
    );
  });

  it("refuses an id the account does not offer", async () => {
    await expectCode(
      resolveExplicitModelBinding(
        { model: "gpt-6.3-astra", provider: "openai-codex" },
        deps({ readOAuthBundle: async () => bundle, listCodexModels: async () => ["gpt-6.1-sol"] })
      ),
      "unknown_model:openai-codex:gpt-6.3-astra"
    );
  });
});

describe("resolveExplicitModelBinding — custom providers verify against declared models", () => {
  it("accepts an id the owner declared for that provider", async () => {
    const result = await resolveExplicitModelBinding(
      { model: "gpt-6.3-astra", provider: "my-router" },
      deps({ readCustomProviders: async () => ({ "my-router": { models: ["gpt-6.3-astra"] } }) })
    );
    expect(result).toEqual({ provider: "my-router", model: "gpt-6.3-astra" });
  });

  it("refuses an id outside the declared list", async () => {
    await expectCode(
      resolveExplicitModelBinding(
        { model: "gpt-6.3-astra", provider: "my-router" },
        deps({ readCustomProviders: async () => ({ "my-router": { models: ["gpt-6.1-sol"] } }) })
      ),
      "unknown_model:my-router:gpt-6.3-astra"
    );
  });

  it("refuses when the provider declares no models to check against", async () => {
    await expectCode(
      resolveExplicitModelBinding(
        { model: "gpt-6.3-astra", provider: "my-router" },
        deps({ readCustomProviders: async () => ({ "my-router": {} }) })
      ),
      "model_unverifiable:my-router:no_declared_models"
    );
  });

  it("refuses an unconfigured provider", async () => {
    await expectCode(
      resolveExplicitModelBinding({ model: "gpt-6.3-astra", provider: "not-configured" }, deps()),
      "unknown_provider:not-configured"
    );
  });

  it("refuses a built-in provider it cannot verify, rather than assuming availability", async () => {
    // `openai` is a real registry provider but has no offline entitlement source here.
    await expectCode(
      resolveExplicitModelBinding({ model: "gpt-6.3-astra", provider: "openai" }, deps()),
      "model_unverifiable:openai:no_model_list"
    );
  });
});
