import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_MEDIA_MARKDOWN_BLOCKS, budgetMarkdownBlocks } from "../src/lib/media/media-markdown-budget.ts";
import { parseMarkdown } from "../src/lib/assistant/markdown-blocks.ts";

test("block budget keeps everything under the cap and reports no truncation", () => {
  const blocks = Array.from({ length: 10 }, (_, i) => ({ i }));
  const budget = budgetMarkdownBlocks(blocks);
  assert.equal(budget.blocks.length, 10);
  assert.equal(budget.truncated, false);
});

test("block budget stops exactly at the cap and reports truncation", () => {
  const blocks = Array.from({ length: MAX_MEDIA_MARKDOWN_BLOCKS + 1 }, (_, i) => ({ i }));
  const budget = budgetMarkdownBlocks(blocks);
  assert.equal(budget.blocks.length, MAX_MEDIA_MARKDOWN_BLOCKS);
  assert.equal(budget.truncated, true);
  assert.equal(budget.blocks.at(-1)?.i, MAX_MEDIA_MARKDOWN_BLOCKS - 1);
});

test("a file of tiny headings cannot exceed the display budget", () => {
  const source = Array.from({ length: 2000 }, (_, i) => `# h${i}`).join("\n");
  const parsed = parseMarkdown(source);
  assert.ok(parsed.length > MAX_MEDIA_MARKDOWN_BLOCKS, "parser itself is unbounded");
  const budget = budgetMarkdownBlocks(parsed);
  assert.equal(budget.blocks.length, MAX_MEDIA_MARKDOWN_BLOCKS);
  assert.equal(budget.truncated, true);
});

test("the helper rejects a nonsensical cap instead of silently budgeting zero", () => {
  assert.throws(() => budgetMarkdownBlocks([1], 0), /positive integer/);
  assert.throws(() => budgetMarkdownBlocks([1], 2.5), /positive integer/);
});
