import { createRoomDelivery } from "./room-delivery.ts";
import { detectShellBridge, type ShellBridge } from "../shell-bridge.ts";
import { createModelSelection } from "./assistant-model-selection.ts";
import { composeSystemPrompt } from "./assistant-presets.ts";
import { toWireHistory, markInterruption } from "./assistant-thread-identity.ts";
import type { AssistantMessage, AssistantState } from "./assistant-types.ts";
import { createWorkspaceActions } from "./assistant-workspace.ts";
import { sendAssistantMessage, type SendContext } from "./assistant-send.ts";
import { applyDeltaToMessage, createStreamDeltaBatcher, replaceMessageById, type FrameScheduler } from "./stream-batcher.ts";
export type { AssistantMessage, AssistantState };
export { initialAssistantState } from "./assistant-initial-state.ts";
import { initialAssistantState } from "./assistant-initial-state.ts";
export type AssistantControllerOptions = FrameScheduler & {
  onModelRejected?: (id: string, prompt: string) => void;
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
  let disposed = false, seq = 0, chatGen = 0, streamGen = 0;
  let streamAbort: AbortController | undefined;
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
    buildSystemPrompt: () => composeSystemPrompt(options.system, state.activePlaybookId),
    beginStream: () => {
      const chat = abortActiveStream();
      const run = ++streamGen;
      const prior = unsavedTurn;
      unsavedTurn = true;
      return { run, chatGen, chat, reject: (id: string, prompt: string) => {
        unsavedTurn = prior;
        options.onModelRejected?.(id, prompt);
      } };
    },
    setStreamAbort: (ctrl) => { streamAbort = ctrl; },
    isStale: (run, chat, ctrl) => disposed || run !== streamGen || chat !== chatGen || ctrl.signal.aborted,
  };
  const models = createModelSelection({
    fetcher, getBridge, getState: () => state, isDisposed: () => disposed, emit,
    hasRestoredSelection: !!options.restored?.selectedModel,
  });
  const { loadModels, selectModel, canUseModel } = models;
  const { submit: deliver, peer } = createRoomDelivery(sendCtx);
  const submit = (input: Parameters<typeof deliver>[0]) =>
    (input.recipient.kind !== "alfa" || canUseModel()) && deliver(input);
  const refreshInspector = () => Promise.all([workspace.refreshInspector(), peer.refresh()]);
  async function loadWorkspace(): Promise<void> {
    if (!disposed) await Promise.all([workspace.loadThreads(), refreshInspector()]);
  }
  const selectProfile = (id: string | null): void => {
    if (!disposed) emit({ activeProfileId: id, ...(id ? { activePlaybookId: null } : {}) });
  };
  const selectPlaybook = (id: string | null): void => {
    if (!disposed) emit({ activePlaybookId: id, ...(id ? { activeProfileId: null } : {}) });
  };
  const sendMessage = (rawPrompt: string): Promise<void> => state.activeProfileId || canUseModel() ? sendAssistantMessage(sendCtx, rawPrompt) : Promise.resolve();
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
    const messages = markInterruption(baseMessages, interrupted);
    emit({ messages, streaming: false, liveActivity: null });
  }
  async function retryLast(): Promise<void> {
    if (disposed || state.streaming) return;
    const lastUserIdx = state.messages.findLastIndex(m => m.role === "user");
    if (lastUserIdx < 0) return;
    const message = state.messages[lastUserIdx];
    if ((message.recipient && message.recipient.kind !== "alfa") || state.messages.at(-1)?.profileName || state.activeProfileId) return;
    if (!canUseModel()) return;
    const prompt = message.text;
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
    models.dispose();
    streamAbort?.abort();
    streamAbort = undefined;
    peer.dispose();
    workspace.dispose();
  }
  return {
    loadModels, loadWorkspace, loadThreads: workspace.loadThreads, refreshInspector, submit, canCheck: peer.canCheck, checkTask: peer.check,
    selectThread: workspace.selectThread, renameThread: workspace.renameThread, deleteThread: workspace.deleteThread,
    selectModel, selectProfile, selectPlaybook, sendMessage, stopStreaming, retryLast, newChat, dispose,
    getState: () => state,
  };
}
