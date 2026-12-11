import assert from "node:assert/strict";
import test from "node:test";
import { groupByRecency } from "../src/lib/files/files-date-groups.ts";

const now = Date.parse("2026-12-11T12:00:00Z");
const day = 86_400_000;
type Row = { name: string; mtime?: number };

test("groupByRecency stays flat when nothing has a time", () => {
  const groups = groupByRecency<Row>([{ name: "a" }, { name: "b" }], now);
  assert.deepEqual(groups.map((group) => group.label), [""]);
  assert.equal(groups[0]?.entries.length, 2);
});

test("groupByRecency uses Windows recency labels and drops empty bands", () => {
  const groups = groupByRecency<Row>([
    { name: "now", mtime: now - 60_000 },
    { name: "yday", mtime: now - day },
    { name: "week", mtime: now - 3 * day },
    { name: "old", mtime: now - 40 * day },
  ], now);
  assert.deepEqual(groups.map((group) => group.label), [
    "Today",
    "Yesterday",
    "Earlier this week",
    "Older",
  ]);
  assert.equal(groups[0]?.entries[0]?.name, "now");
});
