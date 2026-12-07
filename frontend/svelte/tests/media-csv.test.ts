import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_CSV_ROWS, parseCsvPreview } from "../src/lib/media/media-csv.ts";

test("quoted separators, doubled quotes and quoted newlines stay one cell", () => {
  assert.deepEqual(parseCsvPreview('a,"b,c",d').rows, [["a", "b,c", "d"]]);
  assert.deepEqual(parseCsvPreview('"say ""hi"""').rows, [['say "hi"']]);
  assert.deepEqual(parseCsvPreview('a,"line1\nline2",c\nnext,row,here').rows, [
    ["a", "line1\nline2", "c"],
    ["next", "row", "here"],
  ]);
});

test("CRLF works, blank lines are skipped, TSV uses tabs", () => {
  assert.deepEqual(parseCsvPreview("a,b\r\nc,d\r\n").rows, [["a", "b"], ["c", "d"]]);
  assert.deepEqual(parseCsvPreview("a,b\n\nc,d").rows, [["a", "b"], ["c", "d"]]);
  assert.deepEqual(parseCsvPreview("a\tb\tc", "\t").rows, [["a", "b", "c"]]);
});

test("a clean final row without a trailing newline is kept", () => {
  assert.deepEqual(parseCsvPreview("a,b").rows, [["a", "b"]]);
});

test("the row cap stops at 500 rows and says it truncated", () => {
  const text = Array.from({ length: 600 }, (_, i) => `r${i},c${i}`).join("\n");
  const parsed = parseCsvPreview(text);
  assert.equal(parsed.rows.length, MAX_CSV_ROWS);
  assert.equal(parsed.truncated, true);
  assert.deepEqual(parsed.rows[0], ["r0", "c0"]);
});

test("a transport-truncated tail row is dropped instead of shown half-parsed", () => {
  const parsed = parseCsvPreview('a,b\nc,"d', ",", true);
  assert.deepEqual(parsed.rows, [["a", "b"]]);
  assert.equal(parsed.truncated, true);
});

test("a UTF-8 BOM never becomes part of the first visible cell", () => {
  const parsed = parseCsvPreview("\uFEFFname,note\nAda,x");
  assert.equal(parsed.rows[0]?.[0], "name");
  assert.equal(parsed.rows[0]?.[0]?.codePointAt(0), 0x6e);
});

test("an unterminated quote drops its row and marks the preview truncated", () => {
  const parsed = parseCsvPreview('a,b\nc,"unclosed');
  assert.deepEqual(parsed.rows, [["a", "b"]]);
  assert.equal(parsed.truncated, true);
});
