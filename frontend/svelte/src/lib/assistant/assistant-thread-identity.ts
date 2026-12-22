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
  messages.filter((msg) => !msg.error && msg.text.trim().length > 0).map((msg) => ({ role: msg.role, text: msg.text }));
