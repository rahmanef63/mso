import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canTabGoBack, canTabGoForward, closeTab, createWorkspaceState, cycleTab,
  getActiveTab, normalizeWorkspaceState, openTab, recordTabNavigation,
  reopenClosedTab, selectTab, setActivePane, setSplitPath, setTabViewMode,
  stepTabHistory, toggleSplitPane,
} from "../src/lib/files/files-workspace-state.ts";
import {
  fuzzyScore, matchFilesShortcut, rankQuickJumpCandidates,
} from "../src/lib/files/files-shortcuts.ts";
import { entryVisualFor } from "../src/lib/files/files-icon-theme.ts";

test("workspace tabs support open, switch, close, reopen, per-tab history and split pane", () => {
  let ws = createWorkspaceState("/srv/work", "list");
  assert.equal(ws.tabs.length, 1);
  assert.equal(canTabGoBack(getActiveTab(ws)), false);

  ws = recordTabNavigation(ws, ws.activeTabId, "/srv/work/docs");
  ws = recordTabNavigation(ws, ws.activeTabId, "/srv/work/docs/specs");
  assert.equal(canTabGoBack(getActiveTab(ws)), true);
  assert.equal(canTabGoForward(getActiveTab(ws)), false);

  const back1 = stepTabHistory(ws, ws.activeTabId, -1);
  assert.equal(back1.targetPath, "/srv/work/docs");
  ws = back1.workspace;
  assert.equal(canTabGoForward(getActiveTab(ws)), true);

  ws = recordTabNavigation(ws, ws.activeTabId, "/srv/work/src");
  assert.equal(canTabGoForward(getActiveTab(ws)), false);

  ws = openTab(ws, "/srv/logs", "grid");
  assert.equal(ws.tabs.length, 2);
  assert.equal(getActiveTab(ws).path, "/srv/logs");
  assert.equal(getActiveTab(ws).viewMode, "grid");

  ws = cycleTab(ws, 1);
  assert.equal(getActiveTab(ws).path, "/srv/work/src");

  const secondId = ws.tabs[1].id;
  ws = selectTab(ws, secondId);
  ws = setTabViewMode(ws, secondId, "columns");
  ws = closeTab(ws, secondId);
  assert.equal(ws.tabs.length, 1);
  assert.equal(ws.closedTabs.length, 1);

  ws = reopenClosedTab(ws);
  assert.equal(ws.tabs.length, 2);
  assert.equal(getActiveTab(ws).path, "/srv/logs");
  assert.equal(getActiveTab(ws).viewMode, "columns");

  const onlyOne = closeTab(createWorkspaceState("/srv", "list"), "tab-1");
  assert.equal(onlyOne.tabs.length, 1);

  ws = toggleSplitPane(ws, "/srv/work");
  assert.equal(ws.splitOpen, true);
  ws = setSplitPath(ws, "/srv/archive");
  ws = setActivePane(ws, "secondary");
  assert.equal(ws.activePane, "secondary");

  const roundTrip = normalizeWorkspaceState(ws, "~", "list");
  assert.equal(roundTrip.tabs.length, 2);
  assert.equal(roundTrip.splitOpen, true);
  assert.equal(roundTrip.splitPath, "/srv/archive");
});

test("keyboard shortcuts respect editable targets and Quick Jump ranks fuzzy folder matches", () => {
  const base = { ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, inEditable: false };
  assert.equal(matchFilesShortcut({ ...base, key: "k", ctrlKey: true }), "quickJump");
  assert.equal(matchFilesShortcut({ ...base, key: "k", ctrlKey: true, inEditable: true }), "quickJump");
  assert.equal(matchFilesShortcut({ ...base, key: " ", inEditable: true }), null);
  assert.equal(matchFilesShortcut({ ...base, key: " " }), "quickLook");
  assert.equal(matchFilesShortcut({ ...base, key: "ArrowLeft", altKey: true }), "back");
  assert.equal(matchFilesShortcut({ ...base, key: "ArrowRight", altKey: true }), "forward");
  assert.equal(matchFilesShortcut({ ...base, key: "ArrowUp", altKey: true }), "parent");
  assert.equal(matchFilesShortcut({ ...base, key: "F2" }), "renameOrBatch");
  assert.equal(matchFilesShortcut({ ...base, key: "z", ctrlKey: true }), "undo");
  assert.equal(matchFilesShortcut({ ...base, key: "z", ctrlKey: true, shiftKey: true }), "redo");
  assert.equal(matchFilesShortcut({ ...base, key: "s", ctrlKey: true, shiftKey: true }), "toggleSplit");
  assert.equal(matchFilesShortcut({ ...base, key: "t", altKey: true, shiftKey: true }), "reopenTab");

  assert.ok((fuzzyScore("pr", "projects") ?? -1) > (fuzzyScore("pr", "super-archive") ?? -1));
  assert.equal(fuzzyScore("xyz", "projects"), null);

  const ranked = rankQuickJumpCandidates("prj", [
    { label: "docs", path: "/srv/docs", source: "folder" },
    { label: "projects", path: "/srv/projects", source: "folder" },
    { label: "projects", path: "/srv/projects", source: "history" },
  ]);
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].path, "/srv/projects");
});

test("entryVisualFor maps folders, docs, code, archives and media to apple-os-shell icon styles", () => {
  assert.equal(entryVisualFor({ name: "Projects", kind: "dir" }).kind, "folder");
  assert.deepEqual(entryVisualFor({ name: "Budget.pdf", kind: "file", ext: "pdf" }), {
    kind: "doc", badge: "PDF", color: "#ff3b30",
  });
  assert.deepEqual(entryVisualFor({ name: "App.tsx", kind: "file", ext: "tsx" }), {
    kind: "doc", badge: "TS", color: "#8a5cf6",
  });
  assert.deepEqual(entryVisualFor({ name: "archive.zip", kind: "file", ext: "zip" }), {
    kind: "doc", badge: "ZIP", color: "#8e8e93",
  });
  assert.equal(entryVisualFor({ name: "cover.png", kind: "file", ext: "png" }).kind, "image");
  assert.equal(entryVisualFor({ name: "demo.mp3", kind: "file", ext: "mp3" }).kind, "audio");
  assert.equal(entryVisualFor({ name: "clip.mp4", kind: "file", ext: "mp4" }).kind, "video");
});
