import { test } from "node:test";
import assert from "node:assert/strict";
import { parseMarkdown } from "../src/lib/assistant/markdown-blocks.ts";

// MediaMarkdown renders these blocks as Svelte text nodes. This locks the shape
// the viewer depends on: headings, lists with inline segments, fenced code, and
// links only as structured data (never HTML strings, never image blocks).
test("media markdown blocks expose structure without HTML strings", () => {
  const blocks = parseMarkdown([
    "# Title",
    "",
    "- one **bold**",
    "- two `code`",
    "",
    "```js",
    "const x = 1;",
    "```",
    "",
    "Literal <script>alert(1)</script> and [link](https://example.invalid).",
  ].join("\n"));
  assert.deepEqual(blocks.map((block) => block.kind), ["heading", "list", "code", "paragraph"]);
  const list = blocks[1];
  assert.equal(list?.kind, "list");
  if (list?.kind === "list") {
    assert.equal(list.items.length, 2);
    assert.ok(list.items[0]?.some((segment) => segment.kind === "strong"));
    assert.ok(list.items[1]?.some((segment) => segment.kind === "code"));
  }
  const paragraph = blocks[3];
  assert.equal(paragraph?.kind, "paragraph");
  if (paragraph?.kind === "paragraph") {
    const text = paragraph.segments.map((segment) => segment.kind === "link" ? segment.label : segment.text).join("");
    assert.match(text, /<script>alert\(1\)<\/script>/);
  }
});

test("unsafe link schemes stay plain text and images are never a block kind", () => {
  const unsafe = parseMarkdown("[x](javascript:alert(1))");
  assert.equal(unsafe[0]?.kind, "paragraph");
  if (unsafe[0]?.kind === "paragraph") {
    assert.ok(unsafe[0].segments.every((segment) => segment.kind !== "link"), "javascript: must not become a link");
  }

  // The parser has no image block: markdown image syntax degrades to a link
  // segment, and MediaMarkdown renders links as labels, so no image is loaded.
  const image = parseMarkdown("![alt](https://example.invalid/x.png)");
  assert.equal(image[0]?.kind, "paragraph");
  if (image[0]?.kind === "paragraph") {
    const links = image[0].segments.filter((segment) => segment.kind === "link");
    assert.equal(links.length, 1);
    assert.equal(links[0]?.kind === "link" ? links[0].label : "", "alt");
  }
});
