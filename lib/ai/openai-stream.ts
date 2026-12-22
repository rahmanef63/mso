import { chatCompletionsProviderUsage } from "./provider-usage.mjs";
import { randomUUID } from "node:crypto";
import { IncompleteToolCallError, parseToolArguments } from "./tool-arguments";
import { providerErrorText, providerStreamError, PROVIDER_MAX_BYTES, PROVIDER_TIMEOUT_MS } from "./provider-response";
// OpenAI-protocol streaming adapter for /api/assistant. Every provider in the
// @rahmanef/models registry except Anthropic speaks the OpenAI Chat Completions
// wire (POST {baseUrl}/chat/completions, `data: {choices:[{delta}]}` SSE lines
// ending in `data: [DONE]`). The lib's own chat() is buffered, so this is the
// streaming translator: it maps our neutral message/tool shapes to OpenAI's and
// emits the SAME delta|tool_use|done events the Anthropic path does — so the
// client stays provider-agnostic. Errors throw; the route catch emits `error`.
//
// Server-only (uses fetch against the provider with the host-gated BYOK key).

export type OaToolUse = { id: string; name: string; input: Record<string, unknown> };
export type OaMsg =
  | { role: "user"; text: string }
  | { role: "assistant"; text?: string; toolUses?: OaToolUse[] }
  | { role: "tool"; results: { id: string; content: string; isError?: boolean }[] };
export type OaTool = { name: string; description: string; input_schema: Record<string, unknown> };

type OaOutMsg = {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
};

type OaChunk = {
  error?: unknown;
  usage?: {
    prompt_tokens?: number; prompt_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number };
    completion_tokens?: number; completion_tokens_details?: { reasoning_tokens?: number }; total_tokens?: number;
  };
  choices?: Array<{
    delta?: {
      content?: string | null;
      reasoning_content?: string | null;
      reasoning?: string | null;
      tool_calls?: Array<{ index?: number; id?: string; function?: { name?: string; arguments?: string } }>;
    };
    finish_reason?: string | null;
  }>;
};

// Anthropic input_schema IS a JSON Schema, which is what OpenAI wants in
// function.parameters — so tool translation is a straight remap.
function toOpenAITools(tools: OaTool[]) {
  return tools.map((t) => ({
    type: "function" as const,
    function: { name: t.name, description: t.description, parameters: t.input_schema },
  }));
}

function toOpenAIMessages(system: string, messages: OaMsg[]): OaOutMsg[] {
  const out: OaOutMsg[] = [{ role: "system", content: system }];
  for (const m of messages) {
    if (m.role === "user") {
      if (m.text?.trim()) out.push({ role: "user", content: m.text });
    } else if (m.role === "assistant") {
      const msg: OaOutMsg = { role: "assistant", content: m.text || "" };
      if (m.toolUses?.length) {
        msg.tool_calls = m.toolUses.map((u) => ({
          id: u.id,
          type: "function",
          // OpenAI expects arguments as a JSON *string*.
          function: { name: u.name, arguments: JSON.stringify(u.input ?? {}) },
        }));
        if (!m.text) msg.content = null; // content must be null when only tool_calls
      }
      out.push(msg);
    } else {
      // Each tool result becomes its own role:"tool" message keyed by call id.
      for (const r of m.results) out.push({ role: "tool", content: r.content, tool_call_id: r.id });
    }
  }
  return out;
}

// Map OpenAI finish_reason → the stopReason vocab the agent loop already reads
// (it treats "tool_use" as "run the tools, then continue").
function toStopReason(finish: string | null): string {
  if (finish === "tool_calls") return "tool_use";
  if (finish === "length") return "max_tokens";
  return "end_turn";
}

export async function streamOpenAI(opts: {
  resolved: { baseUrl: string; apiKey: string; model: string; provider: string };
  messages: OaMsg[];
  tools?: OaTool[];
  system: string;
  signal: AbortSignal;
  emit: (event: "delta" | "reasoning" | "tool_use" | "done", data: unknown) => void;
  fetchImpl?: typeof fetch;
}): Promise<void> {
  const { resolved, messages, tools, system, emit } = opts;
  const signal = AbortSignal.any([opts.signal, AbortSignal.timeout(PROVIDER_TIMEOUT_MS)]);
  const fetchImpl = opts.fetchImpl ?? fetch;
  if (signal.aborted) return;

  const res = await fetchImpl(`${resolved.baseUrl}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${resolved.apiKey}` },
    body: JSON.stringify({
      model: resolved.model,
      stream: true,
      messages: toOpenAIMessages(system, messages),
      ...(tools && tools.length ? { tools: toOpenAITools(tools) } : {}),
    }),
    signal,
  });
  if (!res.ok || !res.body) {
    const detail = await providerErrorText(res, signal).catch(() => "");
    throw new Error(`${resolved.provider} HTTP ${res.status}${detail ? `: ${detail.slice(0, 300)}` : ""}`);
  }

  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  // tool_call fragments arrive split across chunks; accumulate by index.
  const calls = new Map<number, { id: string; name: string; args: string }>();
  let finish: string | null = null;
  let usage: ReturnType<typeof chatCompletionsProviderUsage> = null;
  let bytes = 0, events = 0, textBytes = 0, argumentBytes = 0;
  const abort = () => { void reader.cancel(signal.reason).catch(() => undefined); };
  signal.addEventListener("abort", abort, { once: true });

  try {
  reading: while (true) {
    if (signal.aborted) { if (opts.signal.aborted) return; throw signal.reason; }
    const { done, value } = await reader.read();
    if (signal.aborted) { if (opts.signal.aborted) return; throw signal.reason; }
    if (done) break;
    bytes += value.byteLength;
    if (bytes > PROVIDER_MAX_BYTES) throw new Error("provider response exceeds byte budget");
    buf += dec.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop() ?? ""; // keep the trailing partial line
    if (Buffer.byteLength(buf) > 256 * 1024) throw new Error("provider SSE record exceeds budget");
    for (const raw of lines) {
      if (++events > 16_384 || Buffer.byteLength(raw) > 256 * 1024) throw new Error("provider SSE event budget exceeded");
      const line = raw.trim();
      if (!line.startsWith("data:")) continue; // skip blank lines / SSE comments
      const data = line.slice(5).trim();
      if (!data) continue;
      if (data === "[DONE]") break reading;
      let chunk: OaChunk;
      try { chunk = JSON.parse(data) as OaChunk; } catch { continue; }
      // Gateways report a mid-stream failure inside an HTTP 200 body.
      if (chunk.error) throw providerStreamError(resolved.provider, chunk.error);
      if (chunk.usage) usage = chatCompletionsProviderUsage(chunk.usage);
      const choice = chunk.choices?.[0];
      if (!choice) continue;
      const reasoning = choice.delta?.reasoning_content ?? choice.delta?.reasoning;
      if (reasoning) {
        if (typeof reasoning !== "string") throw new Error("invalid provider content");
        textBytes += Buffer.byteLength(reasoning);
        if (textBytes > 1024 * 1024) throw new Error("provider text budget exceeded");
        emit("reasoning", reasoning);
      }
      if (choice.delta?.content) {
        if (typeof choice.delta.content !== "string") throw new Error("invalid provider content");
        textBytes += Buffer.byteLength(choice.delta.content);
        if (textBytes > 1024 * 1024) throw new Error("provider text budget exceeded");
        emit("delta", choice.delta.content);
      }
      for (const tc of choice.delta?.tool_calls ?? []) {
        const idx = tc.index ?? 0;
        const cur = calls.get(idx) ?? { id: "", name: "", args: "" };
        if (tc.id) cur.id = tc.id;
        if (tc.function?.name) cur.name = tc.function.name;
        if (tc.function?.arguments) {
          if (typeof tc.function.arguments !== "string") throw new Error("invalid provider tool arguments");
          argumentBytes += Buffer.byteLength(tc.function.arguments);
          if (argumentBytes > 256 * 1024) throw new Error("provider tool argument budget exceeded");
          cur.args += tc.function.arguments;
        }
        if (!calls.has(idx) && calls.size >= 64) throw new Error("provider tool call budget exceeded");
        calls.set(idx, cur);
      }
      if (choice.finish_reason) finish = choice.finish_reason;
    }
  }

  for (const [, c] of [...calls.entries()].sort((a, b) => a[0] - b[0])) {
    if (finish === "length") throw new IncompleteToolCallError(c.name, "output-limit");
    // Some gateways omit ids; two calls must still never share one.
    emit("tool_use", { id: c.id || `call_${randomUUID()}`, name: c.name, input: parseToolArguments(c.args, c.name, tools) });
  }
  emit("done", { stopReason: calls.size ? "tool_use" : toStopReason(finish), ...(usage ? { usage } : {}) });
  } finally {
    signal.removeEventListener("abort", abort);
    await reader.cancel().catch(() => undefined); reader.releaseLock();
  }
}
