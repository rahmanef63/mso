import type { OaMsg, OaToolUse } from "./openai-stream";

export const MAX_ASSISTANT_MESSAGES = 40;

const isRow = (row: unknown): row is OaMsg => Boolean(row) && typeof row === "object" && !Array.isArray(row)
  && ((row as OaMsg).role === "user" || (row as OaMsg).role === "assistant"
    || ((row as OaMsg).role === "tool" && Array.isArray((row as { results?: unknown }).results)));

/**
 * Last `max` rows of a chat, plus the request they answer.
 *
 * A plain `slice(-max)` can cut inside a long tool loop. The user's request then
 * falls out of the window while the model keeps acting, so it is put back in front.
 */
export function boundedMessageWindow(messages: unknown[], max = MAX_ASSISTANT_MESSAGES): OaMsg[] {
  const rows = messages.filter(isRow);
  if (rows.length <= max) return rows;
  const window = rows.slice(-max);
  while (window[0]?.role === "tool") window.shift();
  if (window.some((row) => row.role === "user")) return window;
  const request = rows.findLast((row) => row.role === "user");
  return request ? [request, ...window] : window;
}

/**
 * Every provider rejects a tool result without its call, and a call without its
 * result. Both occur after an interrupted turn or a history cut, and one bad pair
 * makes every later turn of that chat fail. Results nobody asked for are dropped;
 * calls nobody answered get an explicit "not executed" result.
 */
export function pairToolResults(messages: OaMsg[]): OaMsg[] {
  const out: OaMsg[] = [];
  for (let index = 0; index < messages.length; index += 1) {
    const row = messages[index]!;
    if (row.role === "tool") continue; // Only reachable without a preceding call.
    out.push(row);
    const uses: OaToolUse[] = row.role === "assistant" && Array.isArray(row.toolUses) ? row.toolUses : [];
    if (!uses.length) continue;
    const answered = new Map<string, { id: string; content: string; isError?: boolean }>();
    while (messages[index + 1]?.role === "tool") {
      index += 1;
      for (const result of (messages[index] as Extract<OaMsg, { role: "tool" }>).results) answered.set(result.id, result);
    }
    out.push({ role: "tool", results: uses.map((use) => answered.get(use.id)
      ?? { id: use.id, content: "error: no result was recorded; the call was interrupted and its outcome is unknown", isError: true }) });
  }
  return out;
}
