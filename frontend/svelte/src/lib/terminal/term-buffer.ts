// Scrollback search over emulator buffer lines. Pure string helpers so the pane
// can search xterm's live buffer without pulling a DOM into the node tests.
import { findMatches } from "./term-search.ts";

export { stepMatch, matchLabel } from "./term-search.ts";

export type LineMatch = { line: number; start: number; length: number };

/** Case-insensitive search, capped overall so a huge buffer stays responsive. */
export function searchLines(lines: string[], query: string, limit = 500): LineMatch[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const out: LineMatch[] = [];
  for (let line = 0; line < lines.length && out.length < limit; line += 1) {
    for (const match of findMatches(lines[line], needle, limit - out.length)) {
      out.push({ line, start: match.start, length: match.length });
      if (out.length >= limit) break;
    }
  }
  return out;
}

/** Drop trailing blank lines so copied scrollback has no empty tail. */
export function trimTrailingBlank(lines: string[]): string[] {
  let end = lines.length;
  while (end > 0 && lines[end - 1].trim() === "") end -= 1;
  return lines.slice(0, end);
}

export function bufferText(lines: string[]): string {
  return trimTrailingBlank(lines).join("\n");
}
