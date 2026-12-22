import { detectShellBridge, type ShellBridge } from "../shell-bridge.ts";
import { ApiError, readModels, type AssistantWireMessage } from "./assistant-api.ts";
import { findPlaybook } from "./assistant-presets.ts";
import type { AssistantMessage, AssistantState } from "./assistant-types.ts";
import { createWorkspaceActions } from "./assistant-workspace.ts";
import { sendAssistantMessage, type SendContext } from "./assistant-send.ts";
import { applyDeltaToMessage, createStreamDeltaBatcher, replaceMessageById, type FrameScheduler } from "./stream-batcher.ts";
export type { AssistantMessage, AssistantState };
export { initialAssistantState } from "./assistant-initial-state.ts";
import { initialAssistantState } from "./assistant-initial-state.ts";
export type AssistantControllerOptions = FrameScheduler & {
  fetcher?: typeof fetch; bridge?: ShellBridge; initialModel?: string; system?: string; restored?: Partial<AssistantState>;
};

export function createAssistantController(
  update: (state: AssistantState) => void,
  options: AssistantControllerOptions = {},
) {
  const fetcher = options.fetcher ?? fetch;
  const getBridge = () => options.bridge ?? detectShellBridge();
  let state: AssistantState = { ...initialAssistantState(options.initialModel ?? ""), ...options.restored };
  // True from the moment a turn starts until its conversation is written to history.
  let unsavedTurn = Boolean(state.messages.at(-1)?.error);
  let disposed = false, seq = 0, chatGen = 0, streamGen = 0, modelsGen = 0;
  let streamAbort: AbortController | undefined, modelsAbort: AbortController | undefined;

  const messagePrefix = `asst-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const nextId = () => `${messagePrefix}-${++seq}`;
  const emit = (patch: Partial<AssistantState>) => {
    state = { ...state, ...patch };
    if (!disposed) update(state);
  };
  const batcher = createStreamDeltaBatcher((delta) => {
    if (disposed) return;
    emit({ messages: replaceMessageById(state.messages, delta.id, (msg) => applyDeltaToMessage(msg, delta)) });
  }, options);

  const flushStream = (extra?: Partial<AssistantState>) => {
    const delta = batcher.take();
    if (delta) {
      const messages = replaceMessageById(state.messages, delta.id, (msg) => applyDeltaToMessage(msg, delta));
      emit({ ...extra, messages });
    } else if (extra) {
      emit(extra);
    }
  };

  const patchMessage = (id: string, fn: (msg: AssistantMessage) => AssistantMessage, extra?: Partial<AssistantState>) => {
    const delta = batcher.take();
    let messages = state.messages;
    if (delta && delta.id !== id) {
      messages = replaceMessageById(messages, delta.id, (msg) => applyDeltaToMessage(msg, delta));
    }
    messages = replaceMessageById(messages, id, (msg) =>
      fn(delta && delta.id === id ? applyDeltaToMessage(msg, delta) : msg),
    );
    emit({ ...extra, messages });
  };
  const toWireHistory = (messages: AssistantMessage[]): AssistantWireMessage[] =>
    messages.filter((msg) => !msg.error && msg.text.trim().length > 0).map((msg) => ({ role: msg.role, text: msg.text }));

  const abortActiveStream = () => {
    batcher.cancel();
    chatGen++;
    streamGen++;
    streamAbort?.abort();
    streamAbort = undefined;
    return chatGen;
  };

  const workspace = createWorkspaceActions({
    fetcher,
    getBridge,
    getState: () => state,
    isDisposed: () => disposed,
    emit,
    abortActiveStream: () => { haltStream(); unsavedTurn = false; return abortActiveStream(); },
    leaveChat: () => { keepInterruptedTurn(); return abortActiveStream(); },
    onPersisted: () => { unsavedTurn = false; },
    isChatCurrent: (gen) => gen === chatGen,
    toWireHistory,
  });

  const sendCtx: SendContext = {
    get state() { return state; },
    fetcher,
    getBridge,
    workspace,
    disposed: () => disposed,
    nextId,
    emit,
    patchMessage,
    queueStreamDelta: (id, delta) => { if (!disposed) batcher.push(id, delta); },
    flushStream,
    toWireHistory,
    buildSystemPrompt: () => buildSystemPrompt(),
    beginStream: () => {
      const chat = abortActiveStream();
      const run = ++streamGen;
      unsavedTurn = true;
      return { run, chatGen, chat };
    },
    setStreamAbort: (ctrl) => { streamAbort = ctrl; },
    isStale: (run, chat, ctrl) => disposed || run !== streamGen || chat !== chatGen || ctrl.signal.aborted,
  };

  async function loadModels(): Promise<void> {
    if (disposed) return;
    const run = ++modelsGen;
    modelsAbort?.abort();
    const ctrl = (modelsAbort = new AbortController());
    emit({ modelsLoading: true });
    try {
      const models = await readModels(ctrl.signal, fetcher, getBridge());
      if (disposed || run !== modelsGen) return;
      // A saved ref survives a catalog refresh even when the new list (another
      // provider, a custom endpoint that changed) no longer offers it: v1 kept the
      // owner's choice and showed it, and it is now the model the route actually
      // streams, so rewriting it here would switch providers behind their back.
      // A bare id from an older snapshot is upgraded to its canonical ref, because
      // the route requires `provider/model` and would answer 400 to the bare form.
      // When two providers expose the same bare id there is no evidence which one
      // the owner meant, so nothing is upgraded: the stale value stays and the
      // route answers an explicit error instead of redirecting to an arbitrary one.
      const saved = state.selectedModel.trim();
      const exact = saved ? models.find((m) => m.ref === saved) : undefined;
      const byId = saved && !exact ? models.filter((m) => m.id === saved) : [];
      const unambiguous = byId.length === 1 ? byId[0] : undefined;
      const selectedModel = exact?.ref ?? unambiguous?.ref ?? (saved || models[0]?.ref || "");
      emit({ models, selectedModel, modelsLoading: false, error: null });
    } catch (error) {
      if (disposed || run !== modelsGen || ctrl.signal.aborted) return;
      emit({
        modelsLoading: false,
        error: error instanceof ApiError ? error.message : "Could not load models. Check the backend and retry.",
      });
    } finally {
      if (modelsAbort === ctrl) modelsAbort = undefined;
    }
  }

  async function loadWorkspace(): Promise<void> {
    if (!disposed) await Promise.all([workspace.loadThreads(), workspace.refreshInspector()]);
  }

  const selectModel = (model: string): void => { if (!disposed) emit({ selectedModel: model }); };
  const selectProfile = (id: string | null): void => {
    if (!disposed) emit({ activeProfileId: id, ...(id ? { activePlaybookId: null } : {}) });
  };
  const selectPlaybook = (id: string | null): void => {
    if (!disposed) emit({ activePlaybookId: id, ...(id ? { activeProfileId: null } : {}) });
  };

  function buildSystemPrompt(): string | undefined {
    const playbook = findPlaybook(state.activePlaybookId);
    const parts = [options.system?.trim(), playbook?.instructions].filter((p): p is string => Boolean(p));
    return parts.length ? parts.join("\n\n") : undefined;
  }

  const sendMessage = async (rawPrompt: string): Promise<void> =>
    sendAssistantMessage(sendCtx, rawPrompt);

  function stopStreaming(): void {
    if (disposed || !state.streaming) return;
    haltStream();
    workspace.persistCurrentThread(state.messages);
  }

  /** Leaving a chat mid-reply, or after a failed one, must not discard the prompt and partial answer. */
  function keepInterruptedTurn(): void {
    if (!unsavedTurn) return;
    haltStream("The response was interrupted. Retry your message.");
    workspace.persistCurrentThread(state.messages);
  }

  function haltStream(interrupted?: string): void {
    if (!state.streaming) return;
    const pending = batcher.take();
    const baseMessages = pending
      ? replaceMessageById(state.messages, pending.id, (msg) => applyDeltaToMessage(msg, pending))
      : state.messages;
    streamGen++;
    streamAbort?.abort();
    streamAbort = undefined;
    const cleaned = baseMessages.filter((m, idx) =>
      !(idx === baseMessages.length - 1 && m.role === "assistant" && !m.text && !m.reasoning && !m.error),
    );
    const last = cleaned.at(-1);
    const messages = interrupted && last?.role === "assistant" && !last.error
      ? replaceMessageById(cleaned, last.id, (msg) => ({ ...msg, error: interrupted }))
      : cleaned;
    emit({ messages, streaming: false, liveActivity: null });
  }

  async function retryLast(): Promise<void> {
    if (disposed || state.streaming) return;
    let lastUserIdx = -1;
    for (let i = state.messages.length - 1; i >= 0; i--) {
      if (state.messages[i].role === "user") { lastUserIdx = i; break; }
    }
    if (lastUserIdx < 0) return;
    const prompt = state.messages[lastUserIdx].text;
    emit({ messages: state.messages.slice(0, lastUserIdx), error: null });
    await sendMessage(prompt);
  }

  function newChat(): void {
    if (disposed) return;
    keepInterruptedTurn();
    abortActiveStream();
    emit({
      activeThreadId: null, activeThreadTitle: null, activeThreadCreatedAt: 0,
      messages: [], streaming: false, error: null, liveActivity: null,
    });
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    keepInterruptedTurn();
    batcher.cancel();
    chatGen++;
    streamGen++;
    modelsGen++;
    streamAbort?.abort();
    modelsAbort?.abort();
    streamAbort = undefined;
    modelsAbort = undefined;
    workspace.dispose();
  }

  return {
    loadModels, loadWorkspace, loadThreads: workspace.loadThreads, refreshInspector: workspace.refreshInspector,
    selectThread: workspace.selectThread, renameThread: workspace.renameThread, deleteThread: workspace.deleteThread,
    selectModel, selectProfile, selectPlaybook, sendMessage, stopStreaming, retryLast, newChat, dispose,
    getState: () => state,
  };
}
