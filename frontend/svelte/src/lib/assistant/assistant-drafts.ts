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

export const rejectedKey = (key: string) => "unsent:" + key;

// A second draft or a deliberate edit-and-clear must survive a late response.
// Hold the rejected text separately in the same window and conversation only.
export function recoverRejectedDraft(drafts: Record<string, string>, key: string, text: string, untouched: boolean) {
  if (untouched && drafts[key] === "") drafts[key] = text;
  else {
    const backup = rejectedKey(key);
    drafts[backup] = [drafts[backup], text].filter(Boolean).join("\n\n");
  }
}

export function restoreRejectedDraft(drafts: Record<string, string>, key: string) {
  const backup = rejectedKey(key);
  if (!drafts[backup]) return;
  drafts[key] = [drafts[key], drafts[backup]].filter(Boolean).join("\n\n");
  delete drafts[backup];
}
