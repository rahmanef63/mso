import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeViewMode, viewModeLabel } from "../src/lib/files/files-select-actions.ts";

import { modesFor } from "../src/lib/files/files-view-modes.ts";
import { createWorkspaceState, normalizeWorkspaceState } from "../src/lib/files/files-workspace-state.ts";

// The historical table mode is presented as "Details" but its persisted window-state
// value is the legacy "columns". These assertions pin both halves of that
// contract: an old saved state still resolves to a real mode (no throw, no empty
// view), and that mode presents as "Details".
test("persisted viewMode 'columns' resolves to the Details presentation", () => {
  const restored = normalizeViewMode("columns");
  assert.equal(restored, "columns");
  assert.equal(viewModeLabel(restored), "Details");
});

test("unknown or missing persisted viewMode falls back to List instead of throwing", () => {
  for (const raw of [undefined, null, "", "Columns", "tiles", "constructor", "__proto__", 3, {}]) {
    assert.equal(normalizeViewMode(raw), "list");
  }
});

test("every view mode has exactly one stable label", () => {
  assert.deepEqual(
    ["grid", "list", "browser", "gallery", "columns", "tree"].map((m) => viewModeLabel(normalizeViewMode(m))),
    ["Icons", "List", "Columns", "Gallery", "Details", "Tree"],
  );
});

test("Folder columns and Gallery survive tab restore and only appear in the supported shells", () => {
  for (const mode of ["browser", "gallery"] as const) {
    const saved = createWorkspaceState("/home", mode);
    assert.equal(normalizeWorkspaceState(saved, "/home", "list").tabs[0].viewMode, mode);
    assert.equal(modesFor("finder").includes(mode), true);
    assert.equal(modesFor("ios-files").includes(mode), true);
    for (const variant of ["explorer", "dashboard", "android-files"] as const) {
      assert.equal(modesFor(variant).includes(mode), false);
    }
  }
});
