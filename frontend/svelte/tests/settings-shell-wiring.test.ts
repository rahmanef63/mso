import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Bounded trace of the real Settings/Tweaks wiring. No Settings browser fixture
// exists in this repo, so these source-level checks pin the exact code paths the
// store integration test (shell-prefs-settings-integration) feeds:
// WorkspaceRoot bootstrap/reset and SettingsApp/ShellSettingsApp saves.

const read = (relative: string): string =>
  readFileSync(fileURLToPath(new URL(`../src/lib/${relative}`, import.meta.url)), "utf8");

test("WorkspaceRoot restores local choice first and only bootstraps remote shell when absent", () => {
  const workspace = read("shell/WorkspaceRoot.svelte");
  assert.match(workspace, /readLocalShellPrefs\(\)/);
  assert.match(workspace, /hadLocalShellChoice = local\.hadStored/);
  assert.match(workspace, /shellPrefs = resolveBootstrapShellPrefs\(shellPrefs, prefs\.tweaks, hadLocalShellChoice\);/);
});

test("the workspace persists an explicit shell choice through the shared writer", () => {
  const workspace = read("shell/WorkspaceRoot.svelte");
  assert.match(workspace, /writeLocalShellPrefs\(next\)/);
  assert.match(workspace, /function setShellPrefs|onShellPrefsChange/);
});

test("SettingsApp saves through buildShellTweaksPatch, not a bare tweaks write", () => {
  const settings = read("settings/SettingsApp.svelte");
  assert.match(settings, /savePatch\(buildShellTweaksPatch\(next, tweaks\)\)/);
  assert.match(settings, /onShellPrefsChange\?\.\(next\)/);
});

test("ShellSettingsApp saves explicit choices and leaves bootstrap to WorkspaceRoot", () => {
  const shellSettings = read("shell/ShellSettingsApp.svelte");
  assert.match(shellSettings, /const patch = buildShellTweaksPatch\(next, tweaks\)/);
  assert.doesNotMatch(shellSettings, /extractShellPrefsFromTweaks/);
});
