import assert from "node:assert/strict";
import { test } from "node:test";
import { iosHome, libraryMatches } from "../src/lib/shell/ios-home.ts";
import { classifySwipe, createSwipeTracker, swipeThresholds } from "../src/lib/shell/ios-gestures.ts";
import { visibleDockApps } from "../src/lib/shell/shell-registry.ts";

for (const role of ["viewer", "operator", "owner"]) {
  test(`iOS Home and Library preserve the ${role} catalog and launch payloads`, () => {
    const apps = visibleDockApps(role);
    const { dock, grid, library } = iosHome(apps);
    assert.deepEqual(dock.map(({ app }) => app), ["assistant", "files", role === "owner" ? "terminal" : "editor", "settings"]);
    assert.equal(grid.length, 7);
    assert.equal(new Set([...dock, ...grid].map(({ app }) => app)).size, 11);
    assert.deepEqual(libraryMatches(library, "  "), apps);
    for (const app of [...dock, ...grid]) {
      assert.ok(libraryMatches(library, app.title).includes(app));
    }
    const [files] = libraryMatches(library, "  FiLeS ");
    assert.equal(files, apps.find((item) => item.app === "files"));
    assert.equal(files.multi, true);
    assert.equal(files.payload, "~");
    assert.equal(libraryMatches(library, "terminal").length, role === "owner" ? 1 : 0);
    assert.equal(libraryMatches(library, "task-scheduler").length, role === "viewer" ? 0 : 1);
    assert.deepEqual(libraryMatches(library, "x".repeat(1024)), []);
  });
}

test("Home never invents missing apps or duplicates a sparse catalog", () => {
  const [first, second] = visibleDockApps("viewer");
  assert.deepEqual(iosHome([first, second, first]), { dock: [first, second], grid: [], library: [first, second] });
  assert.deepEqual(iosHome([]), { dock: [], grid: [], library: [] });
});

test("Search commits on release in empty Home space and preserves Control Center at the edge", () => {
  for (const width of [320, 390, 640, 641, 844]) {
    const size = { width, height: width > 640 ? 390 : 700 };
    const dy = swipeThresholds(size.width, size.height).down;
    const sample = { ...size, fromHomeSpace: true, fromTopEdge: false, dx: 0, dy, holdMs: 0 };
    assert.equal(classifySwipe(sample), "spotlight");
    assert.equal(classifySwipe({ ...sample, fromTopEdge: true }), "control-center");
    for (const change of [{ dx: dy }, { dy: -dy }, { dy: dy - 1 }, { allowVertical: false }, { fromHomeSpace: false }]) {
      assert.equal(classifySwipe({ ...sample, ...change }), null);
    }
    const gesture = createSwipeTracker();
    const origin = { x: 10, y: 100 };
    const far = { x: 10, y: 100 + dy };
    for (let i = 0; i < 10; i++) {
      gesture.start(origin, sample);
      gesture.move(far);
      assert.equal(gesture.end(origin), null);
      gesture.start(origin, sample);
      gesture.move(far);
      gesture.cancel();
      assert.equal(gesture.end(far), null);
      gesture.start(origin, sample);
      assert.equal(gesture.end(far), "spotlight");
      assert.equal(gesture.end(far), null);
    }
  }
});
