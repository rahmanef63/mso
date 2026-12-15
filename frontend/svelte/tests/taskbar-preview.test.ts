import assert from "node:assert/strict";
import { test } from "node:test";
import { windowCountLabel, windowLabels, windowsForApp, type TaskbarWindow } from "../src/lib/shell/taskbar-preview.ts";

const windows: TaskbarWindow[] = [
  { id: "a", app: "files", title: "Files", minimized: false },
  { id: "b", app: "editor", title: "Code Editor", minimized: false },
  { id: "c", app: "files", title: "Files: notes", minimized: true },
];

test("windowsForApp keeps shell order and ignores other apps", () => {
  assert.deepEqual(windowsForApp(windows, "files").map((win) => win.id), ["a", "c"]);
  assert.deepEqual(windowsForApp(windows, "missing"), []);
});

test("windowCountLabel stays quiet for a single window", () => {
  assert.equal(windowCountLabel(0), null);
  assert.equal(windowCountLabel(1), null);
  assert.equal(windowCountLabel(2), "2 windows");
  assert.equal(windowCountLabel(4), "4 windows");
});

test("same-titled windows receive distinct labels while unique titles remain intact", () => {
  const labels = windowLabels([...windows, { ...windows[0], id: "d", minimized: true }]);
  assert.equal(labels.get("a"), "Files (1)");
  assert.equal(labels.get("d"), "Files (2)");
  assert.equal(labels.get("c"), "Files: notes");
});
