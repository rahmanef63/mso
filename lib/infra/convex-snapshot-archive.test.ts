import { expect, it } from "vitest";
import { zip } from "../../scripts/test-support/convex-snapshot";
import { inspectSnapshot } from "./convex-snapshot-archive";

const contentHash = (row: Record<string, unknown>) => inspectSnapshot(zip([
  ["_tables/documents.jsonl", ""], ["users/documents.jsonl", JSON.stringify(row)],
])).tables[0].contentSha256;

it("orders distinct Unicode-equivalent keys independently of their insertion order", () => {
  const first = { _id: "unicode-fixture", "\u00e9": 1, "e\u0301": 2, nested: { "\u00e9": 3, "e\u0301": 4 } };
  const reversed = { nested: { "e\u0301": 4, "\u00e9": 3 }, "e\u0301": 2, "\u00e9": 1, _id: "unicode-fixture" };
  expect(contentHash(first)).toBe(contentHash(reversed));
  expect(contentHash(first)).not.toBe(contentHash({ ...reversed, "e\u0301": 1, "\u00e9": 2 }));
  expect(contentHash(first)).not.toBe(contentHash({ ...reversed, nested: { "e\u0301": 3, "\u00e9": 4 } }));
});
