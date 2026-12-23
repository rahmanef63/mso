import { fetchJsonSafe, isRecord } from "./assistant-threads-api.ts";
import type { AssistantMessage, PeerSummary } from "./assistant-types.ts";
import type { SendContext } from "./assistant-send.ts";
import { newThreadId } from "./assistant-thread-identity.ts";

const path = "/api/v1/alfa/peers";
const states = new Map([
  ["MESSAGE", "completed"], ["TASK_STATE_SUBMITTED", "pending"], ["TASK_STATE_WORKING", "running"],
  ["TASK_STATE_COMPLETED", "completed"], ["TASK_STATE_FAILED", "failed"], ["TASK_STATE_CANCELED", "canceled"],
  ["TASK_STATE_REJECTED", "blocked"], ["TASK_STATE_INPUT_REQUIRED", "blocked"], ["TASK_STATE_AUTH_REQUIRED", "blocked"],
]);
type Address = NonNullable<AssistantMessage["recipient"]>;
type Pending = { peerId: string; grant: string; taskId: string; thread: string };

// Capability handles stay in this window's controller, never in the transcript or model history.
export function createPeerDelivery(ctx: SendContext) {
  let listing: AbortController | undefined;
  const grants = new Map<string, string>();
  const pending = new Map<string, Pending>();
  const checks = new Map<string, AbortController>();

  async function refresh() {
    listing?.abort();
    grants.clear();
    const ctrl = listing = new AbortController();
    ctx.emit({ peers: [], peersStatus: "loading" });
    try {
      const res = await fetchJsonSafe("GET", path, ctrl.signal, ctx.fetcher, ctx.getBridge());
      if (ctrl.signal.aborted || ctx.disposed()) return;
      if (!res.ok || !isRecord(res.data) || !Array.isArray(res.data.peers)) {
        ctx.emit({ peersStatus: res.ok ? "offline" : res.status });
        return;
      }
      const peers: PeerSummary[] = [];
      for (const p of res.data.peers) {
        if (!isRecord(p) || typeof p.id !== "string" || !p.id || typeof p.alias !== "string" || !p.alias.trim()) continue;
        if (peers.some(peer => peer.id === p.id)) continue;
        if (p.available === true && typeof p.grant === "string" && p.grant) grants.set(p.id, p.grant);
        peers.push({ id: p.id, alias: p.alias, available: grants.has(p.id) });
      }
      ctx.emit({ peers, peersStatus: "ready" });
    } catch {
      if (!ctrl.signal.aborted && !ctx.disposed()) ctx.emit({ peersStatus: "offline" });
    }
  }

  async function receipt(body: Pending | { peerId: string; grant: string; consent: true; message: string }, signal: AbortSignal) {
    const { peerId, grant } = body;
    const payload = "taskId" in body ? { peerId, grant, taskId: body.taskId } : body;
    const res = await fetchJsonSafe("POST", path, signal, ctx.fetcher, ctx.getBridge(), payload, 65_000);
    if (!res.ok) throw new Error([401, 403, 409].includes(res.httpStatus)
      ? "The peer grant is unavailable. Check access and refresh the inspector before sending a new message."
      : "Delivery is unconfirmed. Check the peer before sending again.");
    const row = res.data;
    if (!isRecord(row) || row.peerId !== peerId || typeof row.state !== "string" || !states.has(row.state)
        || ("taskId" in payload && row.taskId !== payload.taskId)) throw new Error("Peer receipt could not be verified.");
    const status = states.get(row.state)!;
    return { status, updatedAt: Date.now(), text: typeof row.text === "string" ? row.text : "",
      taskId: typeof row.taskId === "string" ? row.taskId : undefined };
  }

  async function send(target: Address, text: string, grant: string) {
    const { run, chat } = ctx.beginStream();
    const ctrl = new AbortController();
    ctx.setStreamAbort(ctrl);
    const thread = ctx.state.activeThreadId ?? newThreadId();
    const createdAt = Date.now(), id = ctx.nextId();
    ctx.emit({ streaming: true, activeThreadId: thread, error: null, liveActivity: null, messages: [...ctx.state.messages,
      { id: ctx.nextId(), role: "user", text, createdAt, recipient: target },
      { id, role: "assistant", text: "", createdAt, recipient: target, status: "running" },
    ] });
    try {
      const result = await receipt({ peerId: target.id, grant, message: text, consent: true }, ctrl.signal);
      if (ctx.isStale(run, chat, ctrl)) return;
      if (result.taskId && ["pending", "running", "blocked"].includes(result.status)) {
        pending.set(id, { peerId: target.id, grant, taskId: result.taskId, thread });
      }
      ctx.patchMessage(id, msg => ({ ...msg, ...result }), { streaming: false });
    } catch (err) {
      if (ctx.isStale(run, chat, ctrl)) return;
      ctx.patchMessage(id, msg => ({ ...msg, status: "unknown", updatedAt: Date.now(),
        error: err instanceof Error ? err.message : "Delivery unconfirmed." }), { streaming: false });
    } finally {
      if (!ctx.isStale(run, chat, ctrl)) {
        ctx.setStreamAbort(undefined);
        ctx.workspace.persistCurrentThread(ctx.state.messages);
      }
      if (!ctx.disposed()) void refresh();
    }
  }

  function canCheck(id: string) {
    const entry = pending.get(id);
    return !!entry && entry.thread === ctx.state.activeThreadId && ctx.state.messages.some(m =>
      m.id === id && m.taskId === entry.taskId && m.recipient?.kind === "peer" && m.recipient.id === entry.peerId);
  }

  async function check(id: string) {
    const entry = pending.get(id);
    if (!entry || !canCheck(id) || checks.has(id) || ctx.disposed() || ctx.state.streaming) return;
    const ctrl = new AbortController();
    checks.set(id, ctrl);
    try {
      const result = await receipt(entry, ctrl.signal);
      if (!canCheck(id) || ctx.disposed()) return;
      if (!["pending", "running", "blocked"].includes(result.status)) pending.delete(id);
      ctx.patchMessage(id, msg => ({ ...msg, ...result, text: result.text || msg.text, error: undefined }));
      if (!ctx.state.streaming) ctx.workspace.persistCurrentThread(ctx.state.messages);
    } catch {
      if (canCheck(id) && !ctx.disposed()) ctx.patchMessage(id, m => ({ ...m, error: "Could not refresh this task. Last known status shown." }));
    } finally { checks.delete(id); }
  }

  return {
    refresh, check, canCheck,
    deliver(target: Address, text: string) {
      const grant = grants.get(target.id);
      if (!grant || new TextEncoder().encode(text).length > 24 * 1024) return false;
      grants.delete(target.id);
      void send(target, text, grant);
      return true;
    },
    dispose() {
      listing?.abort();
      for (const ctrl of checks.values()) ctrl.abort();
      pending.clear();
      grants.clear();
    },
  };
}
