import { newThreadId } from "./assistant-thread-identity.ts";
import { ApiError, ModelRejected, streamAssistant, type AssistantWireMessage } from "./assistant-api.ts";
import { runSavedProfile } from "./assistant-cockpit-api.ts";
import type { AssistantMessage, AssistantState, AssistantToolCall } from "./assistant-types.ts";
import type { ShellBridge } from "../shell-bridge.ts";
import type { createWorkspaceActions } from "./assistant-workspace.ts";

export type SendContext = {
  readonly state: AssistantState;
  readonly fetcher: typeof fetch;
  readonly getBridge: () => ShellBridge;
  readonly workspace: ReturnType<typeof createWorkspaceActions>;
  readonly disposed: () => boolean;
  readonly nextId: () => string;
  readonly emit: (patch: Partial<AssistantState>) => void;
  readonly patchMessage: (id: string, fn: (msg: AssistantMessage) => AssistantMessage, extra?: Partial<AssistantState>) => void;
  readonly queueStreamDelta: (id: string, delta: { text?: string; reasoning?: string }) => void;
  readonly flushStream: (extra?: Partial<AssistantState>) => void;
  readonly toWireHistory: (messages: AssistantMessage[]) => AssistantWireMessage[];
  readonly buildSystemPrompt: () => string | undefined;
  readonly beginStream: () => { run: number; chatGen: number; chat: number; reject: (id: string, prompt: string) => void };
  readonly setStreamAbort: (ctrl: AbortController | undefined) => void;
  readonly isStale: (run: number, chat: number, ctrl: AbortController) => boolean;
};

export async function sendAssistantMessage(ctx: SendContext, rawPrompt: string, target?: AssistantMessage["recipient"]): Promise<void> {
  if (ctx.disposed() || ctx.state.streaming) return;
  const prompt = rawPrompt.trim();
  if (!prompt) return;

  const { run, chat: activeChat, reject } = ctx.beginStream();
  const now = Date.now();
  const profileId = target ? (target.kind === "agent" ? target.id : null) : ctx.state.activeProfileId;
  const activeProfile = profileId ? ctx.state.profiles.find(p => p.id === profileId && p.enabled) : null;
  if (profileId && !activeProfile) { ctx.emit({ error: "This saved agent is unavailable. Refresh the inspector." }); return; }
  const recipient = target ?? (activeProfile ? { kind: "agent", id: activeProfile.id, label: activeProfile.name } as const : undefined);
  const model = activeProfile ? [activeProfile.model.provider, activeProfile.model.model].join("/") : ctx.state.selectedModel;
  const userMsg: AssistantMessage = { id: ctx.nextId(), role: "user", text: prompt, createdAt: now, recipient };
  const assistantId = ctx.nextId();
  const assistantMsg: AssistantMessage = {
    id: assistantId, role: "assistant", text: "", createdAt: now, recipient, model, status: "running",
    ...(activeProfile ? { profileName: activeProfile.name } : {}),
  };
  const wireMessages = [...ctx.toWireHistory(ctx.state.messages), { role: "user" as const, text: prompt }];

  ctx.emit({
    activeThreadId: ctx.state.activeThreadId ?? newThreadId(),
    messages: [...ctx.state.messages, userMsg, assistantMsg],
    streaming: true,
    error: null,
    liveActivity: { label: activeProfile ? `Running ${activeProfile.name}...` : "Thinking...", state: "running", toolCount: 0 },
  });

  const ctrl = new AbortController();
  ctx.setStreamAbort(ctrl);
  const stale = () => ctx.isStale(run, activeChat, ctrl);

  try {
    if (activeProfile) {
      const result = await runSavedProfile(
        { profileId: activeProfile.id, profileRevision: activeProfile.revision, prompt },
        ctrl.signal, ctx.fetcher, ctx.getBridge(),
      );
      if (stale()) return;
      const toolCalls: AssistantToolCall[] = result.toolCalls.map((call, idx) => ({
        id: `${result.runId}-tool-${idx}`, name: call.name, status: call.ok ? "done" : "error",
      }));
      ctx.patchMessage(
        assistantId,
        (m) => ({ ...m, text: result.text, taskId: result.runId, status: result.status, updatedAt: Date.now(), ...(toolCalls.length ? { toolCalls } : {}) }),
        {
          streaming: false,
          liveActivity: {
            label: result.status === "partial" ? `${activeProfile.name} returned a partial result` : toolCalls.length ? `${activeProfile.name} completed (${toolCalls.length} tool calls)` : `${activeProfile.name} completed`,
            state: result.status === "partial" ? "error" : "done", toolCount: toolCalls.length,
          },
        },
      );
      ctx.workspace.persistCurrentThread(ctx.state.messages);
      return;
    }

    const system = ctx.buildSystemPrompt();
    let toolCount = 0;
    await streamAssistant(
      {
        messages: wireMessages,
        ...(ctx.state.selectedModel ? { model: ctx.state.selectedModel, modelRevision: ctx.state.selectedRevision } : {}),
        ...(system ? { system } : {}),
      },
      {
        onText(chunk) { if (!stale()) ctx.queueStreamDelta(assistantId, { text: chunk }); },
        onReasoning(chunk) { if (!stale()) ctx.queueStreamDelta(assistantId, { reasoning: chunk }); },
        onToolUse(tool) {
          if (stale()) return;
          toolCount++;
          ctx.patchMessage(
            assistantId,
            (m) => ({ ...m, toolCalls: [...(m.toolCalls ?? []), { id: tool.id, name: tool.name, status: "requested" }] }),
            { liveActivity: { label: `Requested ${tool.name}`, state: "running", toolName: tool.name, toolCount } },
          );
        },
        onError(message) {
          if (stale()) return;
          ctx.patchMessage(assistantId, (m) => ({ ...m, error: message, status: "failed", updatedAt: Date.now() }), {
            streaming: false, error: message, liveActivity: { label: "Turn failed", state: "error", toolCount },
          });
        },
        onDone() {
          if (stale()) return;
          ctx.patchMessage(assistantId, m => ({ ...m, status: "completed", updatedAt: Date.now() }), {
            streaming: false,
            liveActivity: { label: toolCount > 0 ? `Completed (${toolCount} tool calls)` : "Response complete", state: "done", toolCount },
          });
          ctx.workspace.persistCurrentThread(ctx.state.messages);
        },
      },
      ctrl.signal, ctx.fetcher, ctx.getBridge(),
    );
  } catch (error) {
    if (stale()) return;
    if (!activeProfile && error instanceof ModelRejected) {
      reject(assistantId, prompt);
      ctx.emit({ messages: ctx.state.messages.filter(m => m.id !== userMsg.id && m.id !== assistantId),
        selectedModel: "", selectedRevision: "", models: [], providerReady: false,
        streaming: false, error: error.message, liveActivity: null });
      return;
    }
    const message = error instanceof ApiError ? error.message : "Could not reach Alfa Assistant. Check the backend and retry.";
    ctx.patchMessage(assistantId, (m) => ({ ...m, error: message, status: "failed", updatedAt: Date.now() }), {
      streaming: false, error: message, liveActivity: { label: "Turn failed", state: "error", toolCount: 0 },
    });
  } finally {
    if (!stale()) {
      ctx.setStreamAbort(undefined);
      if (ctx.state.streaming) ctx.flushStream({ streaming: false });
    }
  }
}
