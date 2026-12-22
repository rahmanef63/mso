import { HostError } from "./host-error";

const MAX_GLOB_PATTERN_LENGTH = 512;
const MAX_GLOB_WILDCARDS = 16;

type GlobToken = { source: string } & (
  | { kind: "char"; accepts: (char: string) => boolean }
  | { kind: "segment" } // `*`: any run without `/`
  | { kind: "any" }     // `**`: any run
  | { kind: "dirs" }    // `**/`: nothing, or any run ending in `/`
);

function classToken(content: string): GlobToken {
  const source = `[${content}]`;
  try {
    const single = new RegExp(`^${source}$`);
    return { kind: "char", source, accepts: (char) => single.test(char) };
  } catch { throw new HostError("Invalid character class in glob pattern"); }
}

/**
 * Minimal glob parser.
 *
 * Supported syntax:
 * - `*`: matches any characters within one path segment (stops at `/`)
 * - `**`: matches zero or more path segments across `/`
 * - `?`: matches any single character except `/`
 * - `[...]`: character classes (e.g. `[a-z]`, `[0-9]`), including negation `[!abc]` or `[^abc]`
 *
 * NOT supported syntax:
 * - Brace expansion (e.g. `{ts,tsx}`)
 * - Extended globbing (e.g. `+(...)`, `@(...)`, `!(...)`, `?(...)`)
 * - Multi-segment wildcards embedded in words (e.g. `a**b`)
 * - Escaped backslash literals
 */
function parseGlob(pattern: string): GlobToken[] {
  if (pattern.length > MAX_GLOB_PATTERN_LENGTH) throw new HostError("Glob pattern too long");
  const p = pattern
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/\*{3,}/g, "**")
    .replace(/(?:\*\*\/)+/g, "**/");
  const tokens: GlobToken[] = [];
  const literal = (char: string) => {
    tokens.push({ kind: "char", source: "/.^$+(){}[]|\\".includes(char) ? "\\" + char : char, accepts: (other) => other === char });
  };
  let i = 0, wildcards = 0;
  while (i < p.length) {
    const c = p[i];
    if (c === "*") {
      if (++wildcards > MAX_GLOB_WILDCARDS) throw new HostError("Glob pattern too complex");
      if (p[i + 1] === "*") {
        i += 2;
        if (p[i] === "/") { tokens.push({ kind: "dirs", source: "(?:.*\\/)?" }); i++; }
        else tokens.push({ kind: "any", source: ".*" });
      } else { tokens.push({ kind: "segment", source: "[^\\/]*" }); i++; }
    } else if (c === "?") { tokens.push({ kind: "char", source: "[^\\/]", accepts: (char) => char !== "/" }); i++; }
    else if (c === "[") {
      let j = i + 1, content = "";
      if (j < p.length && (p[j] === "!" || p[j] === "^")) { content += "^"; j++; }
      if (j < p.length && p[j] === "]") { content += "\\]"; j++; }
      while (j < p.length && p[j] !== "]") content += p[j++];
      if (j < p.length) { tokens.push(classToken(content)); i = j + 1; }
      else { literal("["); i++; }
    } else { literal(c); i++; }
  }
  return tokens;
}

export function globToRegExp(pattern: string): RegExp {
  return new RegExp(`^${parseGlob(pattern).map((token) => token.source).join("")}$`);
}

/**
 * The matcher to run against real file names. A backtracking RegExp with several
 * wildcards takes exponential time on one long name, on the server's only thread;
 * this tracks every possible position at once, so it is linear in the name.
 */
export function globMatcher(pattern: string): (candidate: string) => boolean {
  const tokens = parseGlob(pattern), end = tokens.length;
  // `inside[i]` marks a `**/` that has consumed characters and still needs its `/`.
  return (candidate) => {
    let at = new Uint8Array(end + 1), inside = new Uint8Array(end + 1);
    const enter = (set: Uint8Array, index: number) => {
      for (let i = index; !set[i]; i++) {
        set[i] = 1;
        if (i === end || tokens[i].kind === "char") return; // every wildcard may match nothing
      }
    };
    enter(at, 0);
    for (const char of candidate.split("")) {
      const nextAt = new Uint8Array(end + 1), nextInside = new Uint8Array(end + 1);
      let live = false;
      for (let i = 0; i < end; i++) {
        if (!at[i] && !inside[i]) continue;
        const token = tokens[i];
        if (token.kind === "dirs") {
          nextInside[i] = 1; live = true;
          if (char === "/") enter(nextAt, i + 1);
        } else if (token.kind === "char") {
          if (token.accepts(char)) { enter(nextAt, i + 1); live = true; }
        } else if (token.kind === "any" || char !== "/") { enter(nextAt, i); live = true; }
      }
      if (!live) return false;
      at = nextAt; inside = nextInside;
    }
    return at[end] === 1;
  };
}
