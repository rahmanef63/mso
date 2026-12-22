import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseMarkdown } from "../src/lib/assistant/markdown-blocks.ts";

test("numbered steps split by a code block keep their numbers", () => {
  const blocks = parseMarkdown("1. Stop it\n\n```bash\nsystemctl stop x\n```\n\n2. Start it\n3. Check it");
  assert.deepEqual(blocks.map((b) => b.kind), ["list", "code", "list"]);
  assert.equal(blocks[2]!.kind === "list" && blocks[2]!.start, 2);
  assert.match(readFileSync(new URL("../src/lib/assistant/MessageContent.svelte", import.meta.url), "utf8"), /start=\{block\.start\}/);
});

test("deep headings render as headings", () => {
  assert.deepEqual(parseMarkdown("#### Notes"), [{ kind: "heading", level: 3, segments: [{ kind: "text", text: "Notes" }] }]);
});

test("a fence with an info string or extra backticks is still code", () => {
  assert.deepEqual(parseMarkdown('```bash title="run.sh"\nls\n```\nafter')[0], { kind: "code", lang: "bash", code: "ls" });
  assert.deepEqual(parseMarkdown("````md\n```js\n1\n```\n````"), [{ kind: "code", lang: "md", code: "```js\n1\n```" }]);
  assert.equal(parseMarkdown("```inline``` text")[0]!.kind, "paragraph");
});
