import { beforeEach, describe, expect, it, vi } from "vitest";

const runSessionSubagent = vi.fn();

vi.mock("@/lib/agent/subagent-runner", () => ({
  runSessionSubagent: (...args: unknown[]) => runSessionSubagent(...args),
}));

const { SUBAGENT_TOOLS } = await import("./tools-subagents");

const tool = SUBAGENT_TOOLS.find((row) => row.name === "agent_subagent_run")!;

function context(extra: Record<string, unknown> = {}) {
  return {
    principal: "owner",
    sessionId: "s1",
    scope: "read",
    capabilities: { list: () => [] },
    ...extra,
  } as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  runSessionSubagent.mockResolvedValue({ status: "completed" });
});

describe("subagent MCP tool contract", () => {
  it("uses one explicit exec-gated foreground delegation boundary", () => {
    expect(tool?.scope).toBe("exec");
    expect(tool?.description).toMatch(/foreground/i);
    expect(tool?.description).toMatch(/isolated context/i);
    expect(tool?.description).toMatch(/does not create a Local Agent peer/i);
    expect(tool?.inputSchema.properties).toHaveProperty("max_turns");
    expect(tool?.inputSchema.properties).toHaveProperty("max_scope");
  });

  it("still requires only the objective, so existing callers are unaffected", () => {
    expect(tool.inputSchema.required).toEqual(["objective"]);
  });

  it("exposes an optional exact model and provider, both documented as a pair", () => {
    expect(tool.inputSchema.properties).toHaveProperty("model");
    expect(tool.inputSchema.properties).toHaveProperty("provider");
    const model = tool.inputSchema.properties.model as { description: string };
    const provider = tool.inputSchema.properties.provider as { description: string };
    expect(model.description).toMatch(/requires provider/i);
    expect(provider.description).toMatch(/required exactly when model is set/i);
    // The contract must not advertise a specific id as available.
    expect(model.description).not.toMatch(/gpt-6\.3-astra is available/i);
  });
});

describe("agent_subagent_run forwarding", () => {
  it("forwards an exact model request to the runner unchanged", async () => {
    await tool.run({ objective: "review", model: "gpt-6.3-astra", provider: "openai-codex" }, context());
    expect(runSessionSubagent).toHaveBeenCalledTimes(1);
    const input = runSessionSubagent.mock.calls[0][0] as Record<string, unknown>;
    expect(input.model).toBe("gpt-6.3-astra");
    expect(input.modelProvider).toBe("openai-codex");
  });

  it("forwards no model at all when the caller omits it", async () => {
    await tool.run({ objective: "review" }, context());
    const input = runSessionSubagent.mock.calls[0][0] as Record<string, unknown>;
    expect(input.model).toBeUndefined();
    expect(input.modelProvider).toBeUndefined();
  });

  it("refuses a non-string model field instead of dropping it", async () => {
    await expect(
      tool.run({ objective: "review", model: 42, provider: "openai-codex" }, context())
    ).rejects.toMatchObject({ code: "invalid_model_binding:model" });
    expect(runSessionSubagent).not.toHaveBeenCalled();
  });

  it("refuses when BOTH fields are non-string, rather than treating the pair as omission", async () => {
    // The dispatcher does not type-check optional properties: without this the
    // pair would be dropped and the caller would silently get the session default.
    await expect(tool.run({ objective: "review", model: 42, provider: 42 }, context())).rejects.toMatchObject({
      code: "invalid_model_binding:model",
    });
    expect(runSessionSubagent).not.toHaveBeenCalled();
  });

  it("refuses blank and whitespace-only fields", async () => {
    for (const value of ["", "   ", "\t\n"]) {
      await expect(
        tool.run({ objective: "review", model: value, provider: "openai-codex" }, context())
      ).rejects.toMatchObject({ code: "invalid_model_binding:model" });
      await expect(
        tool.run({ objective: "review", model: "gpt-6.3-astra", provider: value }, context())
      ).rejects.toMatchObject({ code: "invalid_model_binding:provider" });
    }
    expect(runSessionSubagent).not.toHaveBeenCalled();
  });

  it("refuses an explicitly supplied null", async () => {
    await expect(tool.run({ objective: "review", model: null }, context())).rejects.toMatchObject({
      code: "invalid_model_binding:model",
    });
    expect(runSessionSubagent).not.toHaveBeenCalled();
  });

  it("still inherits when the fields are genuinely absent", async () => {
    await tool.run({ objective: "review" }, context());
    const input = runSessionSubagent.mock.calls[0][0] as Record<string, unknown>;
    expect(input.model).toBeUndefined();
    expect(input.modelProvider).toBeUndefined();
  });

  it("applies the same boundary to the background delegation tool", async () => {
    const start = SUBAGENT_TOOLS.find((row) => row.name === "agent_subagent_start")!;
    await expect(start.run({ objective: "review", model: 42, provider: 42 }, context())).rejects.toMatchObject({
      code: "invalid_model_binding:model",
    });
    await expect(
      start.run({ objective: "review", model: "  ", provider: "  " }, context())
    ).rejects.toMatchObject({ code: "invalid_model_binding:model" });
  });

  it("keeps the delegation scope check ahead of any model handling", async () => {
    await expect(
      tool.run({ objective: "review", model: "gpt-6.3-astra", provider: "openai-codex", max_scope: "exec" }, context())
    ).rejects.toThrow(/exceeds caller scope/);
    expect(runSessionSubagent).not.toHaveBeenCalled();
  });
});
