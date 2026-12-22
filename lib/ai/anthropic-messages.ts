import type Anthropic from "@anthropic-ai/sdk";
import type { OaMsg } from "./wire-types";

export function toAnthropic(messages: OaMsg[]): Anthropic.MessageParam[] {
  const out: Anthropic.MessageParam[] = [];
  // The Messages API refuses a conversation that opens with an assistant turn,
  // which is where a trimmed history can start.
  if (messages[0]?.role === "assistant")
    out.push({ role: "user", content: "[Earlier messages were omitted.]" });
  for (const message of messages) {
    if (message.role === "user") {
      if (message.text?.trim())
        out.push({ role: "user", content: message.text });
      continue;
    }
    if (message.role === "assistant") {
      const content: Anthropic.ContentBlockParam[] = [];
      if (message.text?.trim())
        content.push({ type: "text", text: message.text });
      for (const tool of message.toolUses ?? [])
        content.push({
          type: "tool_use",
          id: tool.id,
          name: tool.name,
          input: tool.input,
        });
      if (content.length) out.push({ role: "assistant", content });
      continue;
    }
    out.push({
      role: "user",
      content: message.results.map((result) => ({
        type: "tool_result" as const,
        tool_use_id: result.id,
        content: result.content,
        is_error: result.isError,
      })),
    });
  }
  return out;
}
