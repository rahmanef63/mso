import test from "node:test";
import assert from "node:assert/strict";
import {
  bookmarkLabelFor,
  isBookmarked,
  normalizeBookmarks,
  removeBookmark,
  toggleBookmark,
} from "../src/lib/files/files-bookmarks.ts";
import {
  buildFilesCommands,
  filterFilesCommands,
} from "../src/lib/files/files-commands.ts";
import { computeFolderStorageSummary } from "../src/lib/files/files-storage-breakdown.ts";
import { normalizeViewMode, viewModeLabel } from "../src/lib/files/files-select-actions.ts";
import { matchFilesShortcut } from "../src/lib/files/files-shortcuts.ts";
import {
  createWorkspaceState,
  normalizeWorkspaceState,
  toggleSplitPane,
} from "../src/lib/files/files-workspace-state.ts";

test("bookmarks: toggle, deduplicate, label, and remove", () => {
  assert.equal(bookmarkLabelFor("~"), "Home");
  assert.equal(bookmarkLabelFor("/srv/projects/mso"), "mso");

  let bms = toggleBookmark([], "/srv/projects/mso");
  assert.equal(bms.length, 1);
  assert.equal(isBookmarked(bms, "/srv/projects/mso"), true);

  bms = toggleBookmark(bms, "/srv/docs");
  assert.equal(bms.length, 2);
  assert.equal(bms[0].path, "/srv/docs");

  // Toggle again removes existing bookmark
  bms = toggleBookmark(bms, "/srv/projects/mso");
  assert.equal(isBookmarked(bms, "/srv/projects/mso"), false);
  assert.equal(bms.length, 1);

  const normalized = normalizeBookmarks([
    { path: "/a/b", label: "Custom" },
    { path: "/a/b", label: "Duplicate" },
    { path: "  " },
    null,
  ]);
  assert.deepEqual(normalized, [{ path: "/a/b", label: "Custom" }]);
  assert.deepEqual(removeBookmark(normalized, "/a/b"), []);
});

test("command palette: builds grouped commands and ranks fuzzy matches", () => {
  const cmds = buildFilesCommands({
    showHidden: true,
    splitOpen: false,
    splitDirection: "horizontal",
    bookmarked: false,
    canBack: true,
    canForward: false,
    canParent: true,
    canCloseTab: false,
    canReopenTab: false,
    canUndo: false,
    canRedo: false,
    selectedCount: 0,
  });

  assert.ok(cmds.some((c) => c.id === "view:tree"));
  assert.ok(cmds.some((c) => c.id === "ws:splitVertical" && c.shortcut === "Ctrl+Alt+S"));
  assert.equal(cmds.find((c) => c.id === "act:batchRename")?.disabled, true);

  const filtered = filterFilesCommands("tree", cmds);
  assert.equal(filtered[0]?.id, "view:tree");

  const splitMatches = filterFilesCommands("split", cmds);
  assert.ok(splitMatches.some((c) => c.id === "ws:splitHorizontal"));
  assert.ok(splitMatches.some((c) => c.id === "ws:splitVertical"));
});

test("storage breakdown: computes exact file totals, buckets, and largest files", () => {
  const summary = computeFolderStorageSummary([
    { name: "src", kind: "dir", size: 0 },
    { name: "hero.png", kind: "file", size: 3_000_000, ext: "png" },
    { name: "app.ts", kind: "file", size: 20_000, ext: "ts" },
    { name: "backup.zip", kind: "file", size: 5_000_000, ext: "zip" },
    { name: "notes.pdf", kind: "file", size: 500_000, ext: "pdf" },
  ]);

  assert.equal(summary.dirCount, 1);
  assert.equal(summary.fileCount, 4);
  assert.equal(summary.totalFileBytes, 8_520_000);
  assert.equal(summary.largestFiles[0]?.name, "backup.zip");
  assert.equal(summary.largestFiles[1]?.name, "hero.png");
  assert.equal(summary.buckets[0]?.id, "archive");
  assert.equal(summary.buckets[1]?.id, "media");
});

test("view modes, shortcuts, and split directions work together", () => {
  assert.equal(normalizeViewMode("tree"), "tree");
  assert.equal(viewModeLabel("tree"), "Tree");
  assert.equal(viewModeLabel(normalizeViewMode("columns")), "Details");

  assert.equal(
    matchFilesShortcut({ key: "P", ctrlKey: true, metaKey: false, altKey: false, shiftKey: true, inEditable: false }),
    "commandPalette",
  );
  assert.equal(
    matchFilesShortcut({ key: "s", ctrlKey: true, metaKey: false, altKey: true, shiftKey: false, inEditable: false }),
    "toggleSplitVertical",
  );
  assert.equal(
    matchFilesShortcut({ key: ".", ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, inEditable: false }),
    "toggleHidden",
  );

  let ws = createWorkspaceState("~", "list");
  assert.equal(ws.splitOpen, false);
  assert.equal(ws.splitDirection, "horizontal");

  ws = toggleSplitPane(ws, "~", "vertical");
  assert.equal(ws.splitOpen, true);
  assert.equal(ws.splitDirection, "vertical");

  // Switching direction keeps split open in the new orientation
  ws = toggleSplitPane(ws, "~", "horizontal");
  assert.equal(ws.splitOpen, true);
  assert.equal(ws.splitDirection, "horizontal");

  // Toggling same direction closes split
  ws = toggleSplitPane(ws, "~", "horizontal");
  assert.equal(ws.splitOpen, false);

  const restored = normalizeWorkspaceState({ ...ws, splitOpen: true, splitDirection: "vertical" }, "~", "list");
  assert.equal(restored.splitDirection, "vertical");
});
