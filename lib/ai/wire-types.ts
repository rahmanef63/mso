// Provider-neutral chat shapes shared by every streaming adapter.
export type OaToolUse = { id: string; name: string; input: Record<string, unknown> };
export type OaMsg =
  | { role: "user"; text: string }
  | { role: "assistant"; text?: string; toolUses?: OaToolUse[] }
  | { role: "tool"; results: { id: string; content: string; isError?: boolean }[] };
export type OaTool = { name: string; description: string; input_schema: Record<string, unknown> };
