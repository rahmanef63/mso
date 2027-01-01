import assert from "node:assert/strict";
import test from "node:test";
import { isFilesIPadPreview, initialPreviewDevice } from "../src/lib/demo/demo-adapter.ts";

test("an iPad review starts only in the offline Files build and keeps the available width", () => {
  const entry = new URL("https://example.test/files?demo=1&device=ipad&revision=abcdefab");
  assert.equal(isFilesIPadPreview("demo", entry), true);
  assert.equal(initialPreviewDevice(true, entry.search), "desktop");
  assert.equal(isFilesIPadPreview("demo", { ...entry, pathname: "/files/", search: "?device=ipad" }), true);
  for (const mode of ["production", "release", "", "preview"]) assert.equal(isFilesIPadPreview(mode, entry), false);
  for (const path of ["/", "/settings", "/files/other", "/files-old"]) {
    assert.equal(isFilesIPadPreview("demo", { pathname: path, search: entry.search }), false);
  }
  for (const device of ["phone", "tablet", "", "ios"]) {
    assert.equal(isFilesIPadPreview("demo", { pathname: "/files", search: "?device=" + device }), false);
  }
});
