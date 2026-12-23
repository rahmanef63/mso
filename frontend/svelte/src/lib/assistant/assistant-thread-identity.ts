import type { AssistantWireMessage } from "./assistant-api.ts";
import type { AssistantMessage } from "./assistant-types.ts";

export const newThreadId = (): string =>
  `thread_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 14)}`;

export function deriveTitle(messages: AssistantMessage[], existing: string | null): string {
  if (existing && existing.trim()) return existing.trim().slice(0, 120);
  const firstUser = messages.find((m) => m.role === "user" && m.text.trim());
  return (firstUser?.text.replace(/\s+/g, " ").trim() || "New chat").slice(0, 80);
}

export const toWireHistory = (messages: AssistantMessage[]): AssistantWireMessage[] =>
  messages.filter((msg, index) => {
    if (msg.error || !msg.text.trim() || msg.profileName) return false;
    if (msg.recipient) return msg.recipient.kind === "alfa";
    // Old saved profiles tagged the assistant reply only.
    return msg.role !== "user" || !messages[index + 1]?.profileName;
  }).map((msg) => ({ role: msg.role, text: msg.text }));

export function markInterruption(messages: AssistantMessage[], error?: string): AssistantMessage[] {
  const last = messages.at(-1);
  if (!last || last.role !== "assistant" || last.error) return messages;
  const external = last.recipient?.kind === "peer" || last.recipient?.kind === "agent";
  if (!external && !last.text && !last.reasoning) return messages.slice(0, -1);
  return [...messages.slice(0, -1), {
    ...last, updatedAt: Date.now(), status: external ? "unknown" : "canceled",
    error: external ? "Stopped waiting. Check delivery before sending again." : error,
  }];
}
