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

  it("ignores a non-string model rather than coercing it", async () => {
    await tool.run({ objective: "review", model: 42, provider: "openai-codex" }, context());
    const input = runSessionSubagent.mock.calls[0][0] as Record<string, unknown>;
    expect(input.model).toBeUndefined();
    // provider alone is then an incomplete binding, which the runner refuses.
    expect(input.modelProvider).toBe("openai-codex");
  });

  it("keeps the delegation scope check ahead of any model handling", async () => {
    await expect(
      tool.run({ objective: "review", model: "gpt-6.3-astra", provider: "openai-codex", max_scope: "exec" }, context())
    ).rejects.toThrow(/exceeds caller scope/);
    expect(runSessionSubagent).not.toHaveBeenCalled();
  });
});
