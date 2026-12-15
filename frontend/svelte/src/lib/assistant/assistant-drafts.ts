import type { AssistantState } from "./assistant-types.ts";

type Conversation = Pick<AssistantState, "activeThreadId" | "messages">;

export function chatKey(id: string | null): string {
  return `chat:${id ?? ""}`;
}

export function syncDraft(
  drafts: Record<string, string>,
  previous: Conversation,
  next: Conversation,
): void {
  const key = chatKey(next.activeThreadId);
  // The first successful turn assigns a thread ID without replacing its messages.
  if (next.activeThreadId && !previous.activeThreadId && previous.messages === next.messages) {
    drafts[key] = drafts[chatKey(previous.activeThreadId)] ?? "";
    drafts[chatKey(previous.activeThreadId)] = "";
  }
  drafts[key] ??= "";
}
