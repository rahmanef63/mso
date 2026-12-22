import { afterEach, describe, expect, it, vi } from "vitest";
import { streamCodex } from "./codex-stream";
import { streamOpenAI, type OaTool } from "./openai-stream";

const finalMessage = vi.hoisted(() => vi.fn());
const sent = vi.hoisted(() => [] as { messages: unknown[] }[]);
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { stream: (body: { messages: unknown[] }) => {
      sent.push(body);
      return Object.assign((async function* () { /* no events */ })(), { finalMessage, abort: () => undefined });
    } };
  },
}));
const { streamPreparedSelectedModel } = await import("./selected-model-stream");

const resolved = { baseUrl: "https://fixture.invalid/v1", apiKey: "synthetic", model: "m", provider: "fixture", protocol: "openai" };
const optional: OaTool = { name: "project_sync", description: "", input_schema: { type: "object", properties: { dry_run: { type: "boolean" } } } };
const required: OaTool = { name: "fs_write", description: "", input_schema: { type: "object", required: ["path"] } };
const body = (...events: unknown[]) => new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), { status: 200 });
const call = (args: string, name = "project_sync", id?: string, index = 0) => ({ choices: [{ delta: { tool_calls: [{ index, ...(id ? { id } : {}), function: { name, arguments: args } }] } }] });
const finish = (reason: string) => ({ choices: [{ delta: {}, finish_reason: reason }] });

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

async function openai(events: unknown[], tools: OaTool[] = [optional]) {
  const emitted: [string, unknown][] = [];
  await streamOpenAI({ resolved, messages: [{ role: "user", text: "x" }], tools, system: "", signal: new AbortController().signal,
    emit: (event, data) => emitted.push([event, data]), fetchImpl: async () => body(...events) });
  return emitted;
}
async function codex(...events: unknown[]) {
  vi.stubGlobal("fetch", async () => body(...events));
  const emitted: [string, unknown][] = [];
  await streamCodex({ bundle: { access: "t" } as never, model: "m", messages: [], system: "", signal: new AbortController().signal, emit: (event, data) => emitted.push([event, data]) });
  return emitted;
}

describe("Chat Completions", () => {
  it("fails the turn on an error frame inside a 200 stream", async () => {
    await expect(openai([{ error: { code: 429, message: "rate limited" } }])).rejects.toThrow("fixture stream failed: 429: rate limited");
  });
  it("never runs a call cut at the output limit or one with unreadable arguments", async () => {
    await expect(openai([call('{"dry_run":tr'), finish("length")])).rejects.toThrow(/output limit.*not run/);
    await expect(openai([call('{"dry_run":tr'), finish("tool_calls")])).rejects.toThrow(/unreadable arguments/);
  });
  it("lets the kernel refuse an unreadable call that has required fields", async () => {
    expect(await openai([call('{"path":', "fs_write", "c1"), finish("tool_calls")], [required])).toContainEqual(["tool_use", { id: "c1", name: "fs_write", input: {} }]);
  });
  it("gives calls without provider ids distinct ids and reports tool_use", async () => {
    const events = await openai([call("{}"), call("{}", "project_sync", undefined, 1), finish("stop")]);
    const ids = events.filter(([event]) => event === "tool_use").map(([, data]) => (data as { id: string }).id);
    expect(new Set(ids).size).toBe(2);
    expect(events.at(-1)).toEqual(["done", { stopReason: "tool_use" }]);
  });
});

describe("Codex Responses", () => {
  it("fails the turn on response.failed and on an error event", async () => {
    await expect(codex({ type: "response.failed", response: { error: { code: "rate_limit_exceeded", message: "quota" } } })).rejects.toThrow("rate_limit_exceeded: quota");
    await expect(codex({ type: "error", code: "server_error", message: "overloaded" })).rejects.toThrow("server_error: overloaded");
  });
  it("reports a truncated answer as max_tokens and refuses a truncated call", async () => {
    const incomplete = (output: unknown[]) => ({ type: "response.incomplete", response: { incomplete_details: { reason: "max_output_tokens" }, output } });
    expect((await codex(incomplete([]))).at(-1)).toEqual(["done", { stopReason: "max_tokens" }]);
    await expect(codex(incomplete([{ type: "function_call", status: "incomplete", name: "fs_write" }]))).rejects.toThrow(/output limit/);
  });
});

describe("streamPreparedSelectedModel", () => {
  const prepared = { kind: "anthropic", provider: "anthropic", model: "m", resolved, customProvider: false } as never;
  const run = (messages: Parameters<typeof streamPreparedSelectedModel>[0]["messages"], emit = vi.fn(), p = prepared) =>
    streamPreparedSelectedModel({ prepared: p, messages, system: "", signal: new AbortController().signal, emit });

  it("does not emit an Anthropic tool call cut at max_tokens", async () => {
    finalMessage.mockResolvedValue({ stop_reason: "max_tokens", content: [{ type: "tool_use", id: "t", name: "fs_write", input: { path: "/a", content: "half" } }] });
    const emit = vi.fn();
    await expect(run([{ role: "user", text: "x" }], emit)).rejects.toThrow(/output limit.*not run/);
    expect(emit).not.toHaveBeenCalled();
  });
  it("sends a valid conversation for a history that starts mid tool loop", async () => {
    finalMessage.mockResolvedValue({ stop_reason: "end_turn", content: [] });
    await run([{ role: "tool", results: [{ id: "gone", content: "x" }] }, { role: "assistant", toolUses: [{ id: "a", name: "t", input: {} }] }, { role: "user", text: "next" }]);
    const messages = sent.at(-1)!.messages as { role: string; content: { type: string; tool_use_id?: string }[] }[];
    expect(messages.map((row) => row.role)).toEqual(["user", "assistant", "user", "user"]);
    expect(messages[2]!.content[0]).toMatchObject({ type: "tool_result", tool_use_id: "a", is_error: true });
  });
  it("reports a provider deadline instead of finishing quietly", async () => {
    const deadline = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(deadline.signal);
    vi.stubGlobal("fetch", async () => new Response(new ReadableStream({ pull() { queueMicrotask(() => deadline.abort(new Error("deadline"))); } })));
    await expect(run([{ role: "user", text: "x" }], vi.fn(), { kind: "openai", provider: "fixture", model: "m", resolved, customProvider: false } as never)).rejects.toThrow(/timed out|deadline/);
  });
});
