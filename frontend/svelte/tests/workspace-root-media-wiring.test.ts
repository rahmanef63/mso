import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// WorkspaceRoot is the one place that owns openApp, so the handoff wiring lives
// there and in LazyWindowBody's files slice. The component fixtures prove the
// Files/Viewer behaviour; these cases pin the shell wiring that carries it,
// including the reusable-window decision (no multi window per file).

const read = (relative: string): string =>
  readFileSync(fileURLToPath(new URL(`../src/lib/${relative}`, import.meta.url)), "utf8");

test("WorkspaceRoot opens the reusable media window with the handed-off path", () => {
  // The window bodies render in WorkspaceWindows, which gets openApp from WorkspaceRoot.
  assert.match(read("shell/WorkspaceRoot.svelte"), /<WorkspaceWindows[\s\S]*?\{openApp\}/);
  const workspace = read("shell/WorkspaceWindows.svelte");
  const handler = /onOpenInMediaViewer=\{\(p\) => openApp\("media", "Media Viewer", p\)\}/g;
  assert.equal(workspace.match(handler)?.length, 1, "exactly one media handoff handler");
  assert.doesNotMatch(
    workspace,
    /openApp\("media", "Media Viewer", p, true\)/,
    "handoff must reuse the viewer window, not spawn one per file",
  );
});

test("only the files slice receives the handoff callback", () => {
  const lazy = read("shell/LazyWindowBody.svelte");
  // declaration, prop type, and the files slice props — nothing else.
  assert.equal(lazy.match(/onOpenInMediaViewer/g)?.length, 3);

  const filesStart = lazy.indexOf('if (win.app === "files")');
  const editorStart = lazy.indexOf('if (win.app === "editor")');
  assert.ok(filesStart >= 0 && editorStart > filesStart);
  assert.match(lazy.slice(filesStart, editorStart), /onOpenInMediaViewer/);

  for (const app of ['"media"', '"settings"', '"memory"', '"inspector"']) {
    const at = lazy.indexOf(`if (win.app === ${app}`);
    if (at < 0) continue;
    const next = lazy.indexOf("    if (win.app ===", at + 1);
    const branch = lazy.slice(at, next < 0 ? undefined : next);
    assert.doesNotMatch(branch, /onOpenInMediaViewer/, `${app} must not receive the files handoff`);
  }
});

test("the media window input still comes from the shared path normaliser", () => {
  const lazy = read("shell/LazyWindowBody.svelte");
  for (const app of ["media", "image-editor"]) {
    assert.match(lazy, new RegExp(`if \\(win\\.app === "${app}"\\)[^;]*initialPath: extractPathPayload\\(win\\.payload\\) \\?\\? undefined`));
  }
});
