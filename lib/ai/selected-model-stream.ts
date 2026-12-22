import type Anthropic from "@anthropic-ai/sdk";
import {
  DEFAULT_PROVIDER,
  hostCredentialStore,
  readConfig,
  readOAuthBundle,
  resolveModelRef,
  safeProviderId,
  selectedCustomConn,
  writeOAuthBundle,
  type OAuthBundle,
} from "@/lib/config/store";
import { resolveModel } from "@/lib/models";
import { safeProviderFetch } from "@/lib/host/ssrf";
import { ensureFreshCodex } from "@/lib/ai/oauth/codex";
import { streamCodex } from "@/lib/ai/codex-stream";
import { streamOpenAI, type OaMsg, type OaTool } from "@/lib/ai/openai-stream";
import { anthropicDonePayload } from "@/lib/ai/usage";
import { anthropicClientHeaders } from "@/lib/ai/custom-provider-headers";
import { pairToolResults } from "./message-window";
import { IncompleteToolCallError } from "./tool-arguments";
import { boundedProviderFetch, PROVIDER_TIMEOUT_MS } from "./provider-response";

export type SelectedModelEvent = "delta" | "reasoning" | "tool_use" | "done";
export type SelectedModelEmit = (
  event: SelectedModelEvent,
  data: unknown,
) => void;

type ResolvedModel = Awaited<ReturnType<typeof resolveModel>>;
export type PreparedSelectedModel =
  | { kind: "codex"; provider: string; model: string; bundle: OAuthBundle }
  | {
      kind: "anthropic";
      provider: string;
      model: string;
      resolved: ResolvedModel;
      customProvider: boolean;
    }
  | {
      kind: "openai";
      provider: string;
      model: string;
      resolved: ResolvedModel;
      customProvider: boolean;
    };

export class SelectedModelConfigError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, status: number) {
    super(code);
    this.code = code;
    this.status = status;
    this.name = "SelectedModelConfigError";
  }
}

export async function prepareSelectedModel(binding?: { provider: string; model: string }): Promise<PreparedSelectedModel> {
  const cfg = await readConfig();
  const provider = binding ? safeProviderId(binding.provider) : cfg.provider || DEFAULT_PROVIDER;
  const model = binding?.model ?? cfg.model;
  if (binding && (!model || model.length > 200 || /\s|\0/.test(model))) throw new SelectedModelConfigError("invalid_model_binding", 400);
  if (provider === "openai-codex") {
    const existing = await readOAuthBundle("openai-codex");
    if (!existing)
      throw new SelectedModelConfigError(`no_api_key:${provider}`, 501);
    try {
      const bundle = await ensureFreshCodex(existing);
      if (bundle !== existing) await writeOAuthBundle("openai-codex", bundle);
      if (!model)
        throw new SelectedModelConfigError("model_not_selected", 400);
      return { kind: "codex", provider, model, bundle };
    } catch (error) {
      if (error instanceof SelectedModelConfigError) throw error;
      throw new SelectedModelConfigError("oauth_refresh_failed", 502);
    }
  }

  try {
    const custom = binding ? Object.entries(cfg.customProviders ?? {}).find(([id]) => id === provider)?.[1] ?? null : await selectedCustomConn();
    const resolved = await resolveModel(binding ? `${provider}/${model}` : await resolveModelRef(), {
      store: hostCredentialStore(),
      baseUrl: custom?.baseUrl,
      protocol: custom?.protocol,
    });
    return {
      kind: resolved.protocol === "anthropic" ? "anthropic" : "openai",
      provider,
      model: resolved.model,
      resolved,
      customProvider: Boolean(custom),
    } as PreparedSelectedModel;
  } catch (error) {
    if (error instanceof SelectedModelConfigError) throw error;
    throw new SelectedModelConfigError(`no_api_key:${provider}`, 501);
  }
}

function toAnthropic(messages: OaMsg[]): Anthropic.MessageParam[] {
  const out: Anthropic.MessageParam[] = [];
  // The Messages API refuses a conversation that opens with an assistant turn,
  // which is where a trimmed history can start.
  if (messages[0]?.role === "assistant")
    out.push({ role: "user", content: "[Earlier messages were omitted.]" });
  for (const message of messages) {
    if (message.role === "user") {
      if (message.text?.trim())
        out.push({ role: "user", content: message.text });
      continue;
    }
    if (message.role === "assistant") {
      const content: Anthropic.ContentBlockParam[] = [];
      if (message.text?.trim())
        content.push({ type: "text", text: message.text });
      for (const tool of message.toolUses ?? [])
        content.push({
          type: "tool_use",
          id: tool.id,
          name: tool.name,
          input: tool.input,
        });
      if (content.length) out.push({ role: "assistant", content });
      continue;
    }
    out.push({
      role: "user",
      content: message.results.map((result) => ({
        type: "tool_result" as const,
        tool_use_id: result.id,
        content: result.content,
        is_error: result.isError,
      })),
    });
  }
  return out;
}

type StreamInput = {
  prepared: PreparedSelectedModel;
  messages: OaMsg[];
  tools?: OaTool[];
  system: string;
  signal: AbortSignal;
  emit: SelectedModelEmit;
};

export async function streamPreparedSelectedModel(opts: StreamInput): Promise<void> {
  const deadline = AbortSignal.timeout(PROVIDER_TIMEOUT_MS);
  await streamProvider({
    ...opts,
    messages: pairToolResults(opts.messages),
    signal: AbortSignal.any([opts.signal, deadline]),
  });
  // The adapters return quietly on abort because the caller asked for it. A deadline
  // was nobody's choice: without this a cut-off answer is reported as complete.
  if (deadline.aborted && !opts.signal.aborted)
    throw new Error(`AI provider timed out after ${PROVIDER_TIMEOUT_MS / 1000} seconds`);
}

async function streamProvider(opts: StreamInput): Promise<void> {
  const { prepared, messages, tools, system, emit, signal } = opts;
  if (prepared.kind === "codex") {
    await streamCodex({
      bundle: prepared.bundle,
      model: prepared.model,
      messages,
      tools,
      system,
      signal,
      emit,
    });
    return;
  }
  if (prepared.kind === "openai") {
    await streamOpenAI({
      resolved: prepared.resolved,
      messages,
      tools,
      system,
      signal,
      emit,
      ...(prepared.customProvider ? { fetchImpl: safeProviderFetch } : {}),
    });
    return;
  }

  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  const anthropic = new Anthropic({
    apiKey: prepared.resolved.apiKey,
    baseURL: prepared.resolved.baseUrl,
    fetch: boundedProviderFetch(prepared.customProvider ? safeProviderFetch : fetch),
    ...anthropicClientHeaders(prepared.customProvider, prepared.resolved.apiKey),
  });
  const ai = anthropic.messages.stream(
    {
      model: prepared.resolved.model,
      max_tokens: 4096,
      system: [
        { type: "text", text: system, cache_control: { type: "ephemeral" } },
      ],
      messages: toAnthropic(messages),
      ...(tools?.length ? { tools: tools as Anthropic.Tool[] } : {}),
    },
    { signal },
  );
  for await (const event of ai) {
    if (signal.aborted) break;
    if (event.type === "content_block_delta") {
      if (event.delta.type === "text_delta") emit("delta", event.delta.text);
      else if (event.delta.type === "thinking_delta" && typeof event.delta.thinking === "string")
        emit("reasoning", event.delta.thinking);
    }
  }
  if (signal.aborted) {
    ai.abort();
    return;
  }
  const final = await ai.finalMessage();
  const uses = final.content.filter(
    (block): block is Anthropic.ToolUseBlock => block.type === "tool_use",
  );
  // The SDK repairs half-written JSON, so a file cut at the output limit would arrive
  // here as a valid write of half the content.
  const last = final.content.at(-1);
  if (final.stop_reason === "max_tokens" && last?.type === "tool_use")
    throw new IncompleteToolCallError(last.name, "output-limit");
  for (const use of uses) {
    emit("tool_use", { id: use.id, name: use.name, input: use.input });
  }
  emit("done", anthropicDonePayload(final));
}
