import type { ProjectMcpTool } from "@/lib/contracts/project-mcp";

const tokens = (text: string) => text
  .normalize("NFKC")
  .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
  .toLowerCase().match(/[a-z0-9]+/g) ?? [];

export function discoveryQuery(raw: unknown): string | undefined {
  if (raw === undefined) return;
  if (typeof raw !== "string" || raw.length > 128 || !/^[a-zA-Z0-9_. -]+$/.test(raw.normalize("NFKC")) || !tokens(raw).length) {
    throw new Error("query must contain a tool name or name terms (up to 128 characters)");
  }
  return raw.trim();
}

type Selection =
  | { status: "exact" | "unique"; name: string }
  | { status: "ambiguous" | "none" | "incomplete" };

// Search only the authorized names. Descriptions and provider hints cannot
// promote a candidate or confer permission to execute it.
export function selectTools(tools: ProjectMcpTool[], query: string, partial: boolean): {
  matches: ProjectMcpTool[]; selection: Selection;
} {
  const exact = tools.filter(tool => tool.name === query);
  const words = [...new Set(tokens(query))];
  const matches = exact.length ? exact : tools.filter(tool => {
    const name = new Set(tokens(tool.name));
    return words.every(word => name.has(word));
  }).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  let selection: Selection;
  if (matches.length > 1) selection = { status: "ambiguous" };
  else if (partial) selection = { status: "incomplete" };
  else if (matches.length === 0) selection = { status: "none" };
  else selection = { status: exact.length ? "exact" : "unique", name: matches[0].name };
  return { matches, selection };
}
