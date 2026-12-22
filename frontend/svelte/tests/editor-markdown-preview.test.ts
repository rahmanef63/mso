import assert from "node:assert/strict";
import test from "node:test";
import { parseMarkdownBlocks } from "../src/lib/editor/editor-markdown.ts";
import { findMatches, replaceAllMatches } from "../src/lib/editor/editor-highlight.ts";

// Every line the paragraph scanner refuses must be consumed by some other branch. When one was
// not, the parser pushed empty paragraphs forever and froze the browser tab. The array cap turns
// a regression into a failure instead of a hung test run.
function parseBounded(source: string) {
  const push = Array.prototype.push;
  let pushes = 0;
  Array.prototype.push = function (...items: unknown[]) {
    if (++pushes > 5_000) throw new Error("parser does not advance");
    return push.apply(this, items);
  };
  try { return parseMarkdownBlocks(source); } finally { Array.prototype.push = push; }
}

test("a fence with an info string is a code block and does not hang the preview", () => {
  assert.deepEqual(parseBounded("```js title=\"a.js\" {1,3}\nlet a;\n```\nafter"), [
    { kind: "code", lang: "js", text: "let a;" },
    { kind: "paragraph", inlines: [{ kind: "text", text: "after" }] },
  ]);
  for (const line of ["```a b c", "```c#", "```x```", "    ```js x", "- ", "1. ", "# ", "> ", "***", "text\n```a b"]) {
    assert.ok(parseBounded(line).length >= 1, JSON.stringify(line));
  }
});

test("case-insensitive find keeps its offsets when lowercasing changes the length", () => {
  // "İ" lowercases to two code units, which shifted every later match by one.
  assert.deepEqual(findMatches("İ foo", "FOO", false).map((m) => [m.start, m.end]), [[2, 5]]);
  assert.equal(replaceAllMatches("İ foo a.b axb", "A.B", "z", false).next, "İ foo z axb");
});
