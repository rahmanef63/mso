import type { ShellBridge } from "../shell-bridge.ts";
import type { AssistantWireMessage } from "./assistant-api.ts";
import {
  deleteThreadRecord,
  listThreads, loadThreadById, readInspector, renameThreadRecord, saveThreadRecord,
} from "./assistant-cockpit-api.ts";
import type { AssistantMessage, AssistantState, ThreadRecord, ThreadSummary } from "./assistant-types.ts";

export type WorkspaceControllerDeps = {
  fetcher: typeof fetch;
  getBridge: () => ShellBridge;
  getState: () => AssistantState;
  isDisposed: () => boolean;
  emit: (patch: Partial<AssistantState>) => void;
  abortActiveStream: () => number;
  leaveChat: () => number;
  onPersisted: () => void;
  isChatCurrent: (gen: number) => boolean;
  toWireHistory: (messages: AssistantMessage[]) => AssistantWireMessage[];
};

export const newThreadId = (): string =>
  `thread_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 14)}`;

function deriveTitle(messages: AssistantMessage[], existing: string | null): string {
  if (existing && existing.trim()) return existing.trim().slice(0, 120);
  const firstUser = messages.find((m) => m.role === "user" && m.text.trim());
  return (firstUser?.text.replace(/\s+/g, " ").trim() || "New chat").slice(0, 80);
}

export function createWorkspaceActions(deps: WorkspaceControllerDeps) {
  let workspaceGen = 0;
  let workspaceAbort: AbortController | undefined;
  let listAbort: AbortController | undefined, selectionAbort: AbortController | undefined;
  const localThreads = new Map<string, ThreadRecord>();
  const localOnly = new Set<string>();
  const pendingWrites = new Map<string, Promise<unknown>>();
  const deleting = new Set<string>();

  function write<T>(id: string, work: () => Promise<T>): Promise<T> {
    const previous = pendingWrites.get(id);
    const operation = previous ? previous.then(work, work) : work();
    pendingWrites.set(id, operation);
    const clear = () => { if (pendingWrites.get(id) === operation) pendingWrites.delete(id); };
    void operation.then(clear, clear);
    return operation;
  }

  const upsertSummary = (summary: ThreadSummary): ThreadSummary[] => {
    const rest = deps.getState().threads.filter((t) => t.id !== summary.id);
    return [summary, ...rest].sort((a, b) => b.updatedAt - a.updatedAt);
  };

  function persistCurrentThread(messages: AssistantMessage[]): void {
    const st = deps.getState();
    if (messages.length === 0) return;
    if (st.threadsStatus === "idle" || st.threadsStatus === "restricted") return;
    const now = Date.now();
    const id = st.activeThreadId ?? newThreadId();
    if (deleting.has(id)) return;
    const createdAt = st.activeThreadCreatedAt || now;
    const title = deriveTitle(messages, st.activeThreadTitle);
    const history = deps.toWireHistory(messages);
    const record = { id, title, createdAt, updatedAt: now, messages, history };
    localThreads.set(id, record);
    localOnly.add(id);
    deps.onPersisted();
    deps.emit({
      activeThreadId: id,
      activeThreadTitle: title,
      activeThreadCreatedAt: createdAt,
      threads: upsertSummary({ id, title, createdAt, updatedAt: now }),
    });
    if (st.threadsStatus === "ready") void saveRecord(record);
  }

  async function saveRecord(record: ThreadRecord): Promise<void> {
    const { id } = record;
    await write(id, async () => {
      const title = localThreads.get(id)?.title ?? record.title;
      const saved = await saveThreadRecord(
        { ...record, title }, new AbortController().signal, deps.fetcher, deps.getBridge(),
      ).catch(() => false);
      if (localThreads.get(id)?.messages === record.messages && saved) localOnly.delete(id);
      if (!saved && !deps.isDisposed()) deps.emit({ threadsNote: "Chat could not be saved on the host. Reload chats to retry." });
    });
  }

  async function loadThreads(): Promise<void> {
    if (deps.isDisposed()) return;
    listAbort?.abort();
    const ctrl = (listAbort = new AbortController());
    deps.emit({ threadsStatus: "loading" });
    try {
      const res = await listThreads(ctrl.signal, deps.fetcher, deps.getBridge());
      if (deps.isDisposed() || ctrl.signal.aborted) return;
      const local = [...localThreads.values()].filter((record) => res.status !== "ready" || localOnly.has(record.id));
      const merged = res.status === "restricted" ? [] : [
        ...res.threads.filter((record) => !localOnly.has(record.id)),
        ...local.map(({ id, title, createdAt, updatedAt }) => ({ id, title, createdAt, updatedAt })),
      ].sort((a, b) => b.updatedAt - a.updatedAt);
      deps.emit({ threads: merged, threadsStatus: res.status, threadsNote: res.note });
      if (res.status === "ready") {
        await Promise.all(local.filter(({ id }) => !pendingWrites.has(id)).map(saveRecord));
      }
    } catch {
      if (!deps.isDisposed() && !ctrl.signal.aborted) {
        deps.emit({ threadsStatus: "offline", threadsNote: "Threads are available locally in this session." });
      }
    } finally {
      if (listAbort === ctrl) listAbort = undefined;
    }
  }

  async function refreshInspector(): Promise<void> {
    if (deps.isDisposed()) return;
    const run = ++workspaceGen;
    workspaceAbort?.abort();
    const ctrl = (workspaceAbort = new AbortController());
    deps.emit({ profilesStatus: "loading", toolsStatus: "loading", sessionsStatus: "loading" });
    try {
      const inspector = await readInspector(ctrl.signal, deps.fetcher, deps.getBridge());
      if (deps.isDisposed() || run !== workspaceGen) return;
      const activeId = deps.getState().activeProfileId;
      const keepProfile = activeId && inspector.profiles.some((p) => p.id === activeId && p.enabled);
      deps.emit({ ...inspector, activeProfileId: keepProfile ? activeId : null });
    } catch {
      if (!deps.isDisposed() && run === workspaceGen) {
        deps.emit({ profilesStatus: "offline", toolsStatus: "offline", sessionsStatus: "offline" });
      }
    } finally {
      if (workspaceAbort === ctrl) workspaceAbort = undefined;
    }
  }

  async function selectThread(id: string): Promise<void> {
    if (deps.isDisposed() || !id) return;
    if (deleting.has(id)) return;
    const activeChat = deps.leaveChat();
    selectionAbort?.abort();
    const local = localThreads.get(id);
    if (local && (localOnly.has(id) || deps.getState().threadsStatus === "offline")) {
      deps.emit({
        activeThreadId: local.id, activeThreadTitle: local.title, activeThreadCreatedAt: local.createdAt,
        messages: local.messages, streaming: false, error: null, liveActivity: null,
      });
      return;
    }
    const ctrl = (selectionAbort = new AbortController());
    const loaded = await loadThreadById(id, ctrl.signal, deps.fetcher, deps.getBridge()).catch(() => null);
    if (selectionAbort === ctrl) selectionAbort = undefined;
    if (deps.isDisposed() || !deps.isChatCurrent(activeChat) || deleting.has(id)) return;
    const record = loaded?.id === id ? loaded : local ?? null;
    if (!record) {
      deps.emit({ threadsNote: "Could not open this chat. Select it again to retry." });
      return;
    }
    localThreads.set(record.id, record);
    deps.emit({
      threadsNote: null,
      activeThreadId: record.id, activeThreadTitle: record.title, activeThreadCreatedAt: record.createdAt,
      messages: record.messages, streaming: false, error: null, liveActivity: null,
    });
  }

  async function renameThread(id: string, rawTitle: string): Promise<void> {
    if (deps.isDisposed() || deleting.has(id)) return;
    const title = rawTitle.trim().slice(0, 120);
    if (!title) return;
    const summary = deps.getState().threads.find((thread) => thread.id === id);
    if (!summary) return;
    await write(id, async () => {
      const updated = localOnly.has(id)
        ? { ...summary, title, updatedAt: Date.now() }
        : await renameThreadRecord(id, title, new AbortController().signal, deps.fetcher, deps.getBridge()).catch(() => null);
      if (deps.isDisposed()) return;
      if (!updated) {
        deps.emit({ threadsNote: "Could not rename this chat. Try again." });
        return;
      }
      const existing = localThreads.get(id);
      if (existing) localThreads.set(id, { ...existing, ...updated });
      deps.emit({
        threads: upsertSummary(updated), threadsNote: null,
        ...(deps.getState().activeThreadId === id ? { activeThreadTitle: updated.title } : {}),
      });
    });
  }

  async function deleteThread(id: string): Promise<boolean> {
    if (deps.isDisposed() || deleting.has(id)) return false;
    deleting.add(id);
    const removed = await write(id, () => localOnly.has(id) && deps.getState().threadsStatus !== "ready"
      ? Promise.resolve(true)
      : deleteThreadRecord(id, new AbortController().signal, deps.fetcher, deps.getBridge()).catch(() => false));
    deleting.delete(id);
    if (deps.isDisposed()) return false;
    if (!removed) {
      deps.emit({ threadsNote: "Could not delete this chat. Try again." });
      return false;
    }
    localThreads.delete(id);
    localOnly.delete(id);
    const st = deps.getState();
    const deletingActive = st.activeThreadId === id;
    if (deletingActive) deps.abortActiveStream();
    deps.emit({
      threads: st.threads.filter((t) => t.id !== id),
      ...(deletingActive
        ? { activeThreadId: null, activeThreadTitle: null, activeThreadCreatedAt: 0, messages: [], streaming: false, error: null, liveActivity: null }
        : {}),
    });
    return true;
  }

  function dispose(): void {
    workspaceGen++;
    workspaceAbort?.abort();
    listAbort?.abort();
    selectionAbort?.abort();
    workspaceAbort = undefined;
  }

  return { persistCurrentThread, loadThreads, refreshInspector, selectThread, renameThread, deleteThread, dispose };
}
