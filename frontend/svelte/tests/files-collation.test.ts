import assert from "node:assert/strict";
import { test } from "node:test";
import { filterAndSortEntries } from "../src/lib/files/files-entry-meta.ts";

test("directory priority and stable locale, numeric, accent and tie order survive repeated filtering", () => {
  const entries = ["É2", "e2", "E10", "E1", ".extra", "E30"].map((name, i) =>
    ({ name, size: 1, kind: i === 5 ? "dir" as const : "file" as const }));
  const original = [...entries];
  for (const dir of ["asc", "desc"] as const) {
    for (const field of ["name", "size", "mtime"] as const) {
      for (const query of ["", "E"]) {
        const expected = entries.filter(e => !e.name.startsWith(".") && e.name.toLowerCase().includes(query.toLowerCase()))
          .sort((a, b) => a.kind === b.kind
            ? a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }) * (dir === "asc" ? 1 : -1)
            : a.kind === "dir" ? -1 : 1);
        assert.deepEqual(filterAndSortEntries(entries, {query, showHidden: false, sort: {field, dir}}), expected);
      }
    }
  }
  assert.deepEqual(entries, original);
});
