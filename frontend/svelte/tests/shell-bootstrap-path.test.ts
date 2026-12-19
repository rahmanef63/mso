import { test } from "node:test";
import { workspaceAppForPath } from "../src/lib/shell/shell-registry.ts";
import assert from "node:assert/strict";
import {
  DEFAULT_SHELL_PREFS,
  resolveBootstrapShellPrefs,
  type ShellPrefs,
} from "../src/lib/shell/shell-prefs-store.ts";

// Runs the actual bootstrap policy WorkspaceRoot now calls. No source pattern
// assertions and no browser: the shipping function is exercised directly.

const localWindows: ShellPrefs = { ...DEFAULT_SHELL_PREFS, desktop: "windows", override: "windows" };

test("a server legacy preset applies when this device has no local choice", () => {
  const prefs = resolveBootstrapShellPrefs(DEFAULT_SHELL_PREFS, { preset: "windows" }, false);
  assert.equal(prefs.desktop, "windows");
  assert.equal(prefs.override, "windows");
});

test("invalid modern shell fields fall through to the legacy preset", () => {
  const prefs = resolveBootstrapShellPrefs(DEFAULT_SHELL_PREFS, { shell: { desktop: "linux" }, preset: "android" }, false);
  assert.equal(prefs.mobile, "android");
  assert.equal(prefs.override, "android");
});

test("an empty shell object also falls through to the preset", () => {
  const prefs = resolveBootstrapShellPrefs(DEFAULT_SHELL_PREFS, { shell: {}, preset: "windows" }, false);
  assert.equal(prefs.desktop, "windows");
});

test("a valid modern shell object wins over the legacy preset", () => {
  const prefs = resolveBootstrapShellPrefs(DEFAULT_SHELL_PREFS, { shell: { desktop: "dashboard" }, preset: "windows" }, false);
  assert.equal(prefs.desktop, "dashboard");
  assert.equal(prefs.override, DEFAULT_SHELL_PREFS.override);
});

test("an explicit false shell field is still a valid modern object", () => {
  const prefs = resolveBootstrapShellPrefs(DEFAULT_SHELL_PREFS, { shell: { dockGrouped: false }, preset: "windows" }, false);
  assert.equal(prefs.dockGrouped, false);
  assert.equal(prefs.desktop, DEFAULT_SHELL_PREFS.desktop);
});

test("a deliberate local choice always beats the server preset", () => {
  const prefs = resolveBootstrapShellPrefs(localWindows, { preset: "android" }, true);
  assert.deepEqual(prefs, localWindows);
});

test("a palette preset or no tweaks leaves the local base untouched", () => {
  assert.deepEqual(resolveBootstrapShellPrefs(localWindows, { preset: "modern-minimal" }, false), localWindows);
  assert.deepEqual(resolveBootstrapShellPrefs(localWindows, undefined, false), localWindows);
});

test("login accepts only one explicit registered app path", () => {
  for (const app of ["integrations", "store", "n8n", "jellykit"]) {
    assert.deepEqual(workspaceAppForPath("/login", `?returnTo=%2F${app}`), { app });
  }
  for (const path of ["", "/", "//store", "https://example.org", "/files/notes.txt", "/store?x", "/login", "/unknown"]) {
    assert.equal(workspaceAppForPath("/login", "?returnTo=" + encodeURIComponent(path)), null);
  }
  assert.equal(workspaceAppForPath("/login", "?returnTo=/store&returnTo=/files"), null);
  assert.equal(workspaceAppForPath("/", "?returnTo=/integrations"), null);
  assert.deepEqual(workspaceAppForPath("/files/a.txt"), { app: "files", path: "/a.txt" });
});
