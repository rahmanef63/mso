import type { AssistantModel } from "./assistant-api";

export type ComposerRecipient = {
  kind: "alfa" | "owner" | "peer" | "agent";
  id: string;
  label: string;
  disabledReason?: string;
  revision?: number;
  scope?: string;
  model?: string;
};

export type ComposerSubmission = {
  recipient: ComposerRecipient;
  text: string;
  confirmed: boolean;
  requestId: string;
};

export type ComposerProps = {
  alfaSetup?: import("svelte").Snippet;
  draft: string;
  textareaEl?: HTMLTextAreaElement;
  sessionKey: string;
  recipients?: readonly ComposerRecipient[];
  activeProfileId?: string | null;
  models: AssistantModel[];
  modelsLoading: boolean;
  selectedModel: string;
  streaming: boolean;
  activeModeLabel: string | null;
  profileModel?: string;
  onSelectModel: (model: string) => void;
  onClearMode: () => void;
  onSubmit: (submission: ComposerSubmission) => boolean | Promise<boolean>;
  onStop: () => void;
  prompts?: string[];
  onPick?: (prompt: string) => void;
};

export type TextAttachment = { name: string; content: string };
export const defaultRecipient: ComposerRecipient = { kind: "alfa", id: "alfa", label: "AI Alfa" };
export const recipientKinds = { alfa: "Assistant", owner: "Note to self", agent: "Agent", peer: "Peer" };
export const recipientKey = ({ kind, id }: Pick<ComposerRecipient, "kind" | "id">) => JSON.stringify([kind, id]);
export const draftScope = (session: string, target: string) => JSON.stringify([session, target]);

// A mention is a leading addressing command. Embedded @ signs and email addresses stay literal.
export function mention(text: string) {
  const match = /^\s*@([^\s]*)\s*/u.exec(text);
  return match ? { query: match[1].toLowerCase(), rest: text.slice(match[0].length) } : null;
}

export function matchRecipients(recipients: readonly ComposerRecipient[], query: string) {
  return recipients.filter(({ kind, id, label }) =>
    [kind, id, label, recipientKinds[kind]].some((value) => value.toLowerCase().includes(query)));
}

export async function readAttachment(file: File): Promise<TextAttachment> {
  if (!/^[\p{L}\p{N}_][\p{L}\p{N} ._()-]{0,95}\.(?:txt|md)$/iu.test(file.name)
    || !["", "text/plain", "text/markdown", "text/x-markdown"].includes(file.type)) {
    throw new Error("Choose a plain text (.txt) or Markdown (.md) file.");
  }
  if (file.size > 4096) throw new Error("Choose a text file up to 4 KiB.");
  let content: string;
  try {
    content = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    throw new Error("Could not read the file. Choose UTF-8 text.");
  }
  if (!content.trim() || /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(content.replace(/[\r\n\t]/g, ""))) {
    throw new Error("Choose a nonempty file without binary or hidden control characters.");
  }
  return { name: file.name, content };
}

export function messageText(draft: string, attachment?: TextAttachment): string {
  if (!attachment) return draft.trim();
  const data = attachment.content.replace(/\r\n?/g, "\n").replace(/^/gm, "> ");
  return [draft.trim(), `Attached text from ${attachment.name}\n${data}`].filter(Boolean).join("\n\n").trimEnd();
}

export function submissionProblem(recipient: ComposerRecipient | undefined, text: string, attached: boolean) {
  if (!recipient) return "This recipient is unavailable. Choose another recipient.";
  if (recipient.disabledReason) return recipient.disabledReason;
  if (recipient.kind === "peer" && attached) return "Peers can receive text messages only.";
  if (recipient.kind === "peer" && new TextEncoder().encode(text).length > 24 * 1024) {
    return "Shorten the peer message to 24 KiB or less.";
  }
  if (recipient.kind === "agent") {
    const body = JSON.stringify({ profileId: recipient.id, profileRevision: recipient.revision ?? 1, prompt: text });
    if (text.length > 8000 || new TextEncoder().encode(body).length > 16 * 1024) {
      return "Shorten the agent request to fit 8,000 characters and 16 KiB including the attachment.";
    }
  }
  return "";
}

export const needsReview = ({ kind }: ComposerRecipient, attached: boolean) =>
  kind === "agent" || kind === "peer" || attached;

export type SendAttempt = { fingerprint: string; requestId: string };

export function prepareAttempt(fingerprint: string, previous?: SendAttempt): SendAttempt {
  if (previous?.fingerprint === fingerprint) return previous;
  // Non-TLS LAN hosts can expose getRandomValues without randomUUID.
  const requestId = crypto.randomUUID?.()
    ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, "0")).join("");
  return { fingerprint, requestId };
}
