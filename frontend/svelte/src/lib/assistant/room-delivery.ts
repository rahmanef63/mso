import type { ComposerRecipient, ComposerSubmission } from "./composer.ts";
import type { AssistantState } from "./assistant-types.ts";
import { newThreadId } from "./assistant-thread-identity.ts";
import { sendAssistantMessage, type SendContext } from "./assistant-send.ts";
import { createPeerDelivery } from "./peer-delivery.ts";

export function roomRecipients(view: AssistantState): ComposerRecipient[] {
  const peers = view.peers ?? [];
  return [
    { kind: "alfa", id: "alfa", label: "AI Alfa" },
    { kind: "owner", id: "owner", label: "Owner", scope: "Note in this chat only" },
    ...view.profiles.map(p => ({
      kind: "agent" as const, id: p.id, label: p.name, revision: p.revision, scope: p.runtime, model: [p.model.provider, p.model.model].filter(Boolean).join("/"),
      ...(!p.enabled || view.profilesStatus !== "ready" ? { disabledReason: "Agent unavailable" } : {}),
    })),
    ...peers.map(peer => ({
      kind: "peer" as const, id: peer.id, label: peer.alias, scope: "A2A · One message",
      ...(!peer.available ? { disabledReason: "Not paired" } : {}),
    })),
    ...(!peers.length ? [{ kind: "peer" as const, id: "", label: "A2A peer",
      disabledReason: view.peersStatus === "loading" ? "Checking access" :
        view.peersStatus === "restricted" ? "Access restricted" : view.peersStatus === "ready" ? "No paired peers" : "Peer service unavailable" }] : []),
  ];
}

export function createRoomDelivery(ctx: SendContext) {
  const peer = createPeerDelivery(ctx);
  const submitted = new Set<string>();

  function submit({ recipient, text, requestId, confirmed }: ComposerSubmission) {
    if (ctx.disposed() || ctx.state.streaming || !text.trim() || !requestId || submitted.has(requestId)) return false;
    const match = roomRecipients(ctx.state).find(r => r.kind === recipient.kind && r.id === recipient.id);
    if (!match || match.disabledReason || match.revision !== recipient.revision || match.label !== recipient.label) {
      ctx.emit({ error: "The recipient changed. Refresh the inspector and select a recipient again." });
      return false;
    }
    if ((match.kind === "peer" || match.kind === "agent") && confirmed !== true) return false;
    const { kind, id, label } = match;
    const target = { kind, id, label };
    submitted.add(requestId);
    if (kind === "peer") {
      if (peer.deliver(target, text)) return true;
      ctx.emit({ error: "Peer access is unavailable. Refresh the inspector." });
      return false;
    }
    if (kind === "owner") {
      const now = Date.now();
      ctx.emit({ activeThreadId: ctx.state.activeThreadId ?? newThreadId(), liveActivity: null, error: null,
        messages: [...ctx.state.messages, { id: ctx.nextId(), role: "user", createdAt: now, recipient: target, text }] });
      ctx.workspace.persistCurrentThread(ctx.state.messages);
    } else {
      void sendAssistantMessage(ctx, text, target);
    }
    return true;
  }
  return { submit, peer };
}
