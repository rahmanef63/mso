import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  addTab, closeTab, createTab, nextTabNumber, renameTab, sanitizeTitle, statusLabel, tabStatus,
  MAX_TABS, bindSession,
} from "../src/lib/terminal/term-tabs.ts";
import { SNIPPETS, snippetCommand } from "../src/lib/terminal/term-snippets.ts";
import { findMatches, matchLabel, stepMatch } from "../src/lib/terminal/term-search.ts";
import { searchLines } from "../src/lib/terminal/term-buffer.ts";
import { resolveThemeMode } from "../src/lib/terminal/term-theme.ts";
import { ALL_KEYS } from "../src/lib/terminal/term-keybar.ts";
import { clampKeyboardInset, elementKeyboardInset } from "../src/lib/terminal/term-keyboard.ts";

// Slice-level behaviour that survives the move to a real xterm emulator: tab
// workspace rules, snippet lookup, scrollback search and theme resolution.

test("scrollback search finds matches, cycles with wraparound and labels the count", () => {
  const text = "error: one\nwarning: two\nerror: three";
  const matches = findMatches(text, "ERROR");
  assert.equal(matches.length, 2);
  assert.deepEqual(matches.map((m) => m.start), [0, text.lastIndexOf("error")]);
  assert.equal(findMatches(text, "   ").length, 0);
  assert.equal(findMatches(text, "error", 1).length, 1);
  assert.equal(stepMatch(-1, 2, 1), 0);
  assert.equal(stepMatch(1, 2, 1), 0);
  assert.equal(stepMatch(0, 2, -1), 1);
  assert.equal(stepMatch(0, 0, 1), -1);
  assert.equal(matchLabel(0, 3), "1 of 3");
  assert.equal(matchLabel(-1, 0), "No matches");
  assert.equal(searchLines(["error", "ok", "error"], "error").length, 2);
});

test("tab workspace adds, renames, closes and never drops to zero tabs", () => {
  let tabs = [createTab(1)];
  assert.equal(tabs[0].title, "Terminal");
  assert.equal(nextTabNumber(tabs), 2);
  const added = addTab(tabs, "/srv");
  assert.equal(added.activeId, 2);
  assert.equal(added.tabs[1].title, "Terminal 2");
  assert.equal(added.tabs[1].cwd, "/srv");

  let full = [createTab(1)];
  for (let i = 1; i < MAX_TABS; i++) full = addTab(full).tabs;
  assert.equal(full.length, MAX_TABS);
  assert.equal(addTab(full).activeId, null);
  assert.equal(addTab(full).tabs.length, MAX_TABS);

  const renamed = renameTab(added.tabs, 1, "  build   logs  ");
  assert.equal(renamed[0].title, "build logs");
  assert.equal(renameTab(added.tabs, 1, "   ")[0].title, "Terminal");
  assert.equal(sanitizeTitle("x".repeat(60), "fallback").length, 40);

  const closed = closeTab(added.tabs, 2, "/srv");
  assert.equal(closed.tabs.length, 1);
  assert.equal(closed.activeId, 1);
  const last = closeTab([createTab(1)], 1, "/srv");
  assert.equal(last.tabs.length, 1);
  assert.equal(last.tabs[0].id, 2);
  assert.equal(closeTab([createTab(1)], 99).activeId, null);
  assert.deepEqual(bindSession(added.tabs, 2, "pty-9").map((t) => t.sessionId), [null, "pty-9"]);

  assert.equal(tabStatus("connected"), "connected");
  assert.equal(tabStatus("connecting"), "connecting");
  assert.equal(tabStatus("error"), "error");
  assert.equal(tabStatus("idle"), "disconnected");
  assert.equal(tabStatus("closed"), "disconnected");
  assert.equal(statusLabel("disconnected"), "Disconnected");
  assert.equal(statusLabel("error"), "Error");
  tabs = closed.tabs;
  assert.equal(tabs.length, 1);
});

test("snippets map ids to shell commands and stay inert on unknown ids", () => {
  const ids = SNIPPETS.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(snippetCommand("disk"), "df -h");
  assert.match(snippetCommand("docker"), /docker ps/);
  assert.match(snippetCommand("systemd"), /systemctl/);
  assert.equal(snippetCommand("missing"), "");
  assert.equal(SNIPPETS.every((s) => s.command.length > 0 && s.label.length > 0), true);
});

test("theme mode prefers an explicit data-theme over the OS preference", () => {
  assert.equal(resolveThemeMode("dark", false), "dark");
  assert.equal(resolveThemeMode("light", true), "light");
  assert.equal(resolveThemeMode("", true), "dark");
  assert.equal(resolveThemeMode(undefined, false), "light");
});

test("every key-bar action sends non-empty bytes and unique labels", () => {
  const labels = ALL_KEYS.map((key) => key.label);
  assert.equal(new Set(labels).size, labels.length);
  for (const key of ALL_KEYS) {
    assert.equal(key.seq.length > 0, true, `${key.label} has no sequence`);
    assert.match(key.aria, /^[A-Z]/);
  }
  assert.ok(labels.includes("Esc"));
  assert.ok(labels.includes("Tab"));
  assert.ok(labels.includes("Up"));
  assert.ok(labels.includes("^C"));
});

test("keyboard inset is the covered part of the pane and keeps the status row", () => {
  assert.equal(elementKeyboardInset(800, { height: 800, offsetTop: 0 }), 0);
  assert.equal(elementKeyboardInset(800, { height: 500, offsetTop: 0 }), 300);
  assert.equal(elementKeyboardInset(400, { height: 500, offsetTop: 0 }), 0);
  assert.equal(elementKeyboardInset(800, { height: 480, offsetTop: 20 }), 300);
  assert.equal(elementKeyboardInset(Number.NaN, { height: 400, offsetTop: 0 }), 0);
  assert.equal(clampKeyboardInset(300, 200), 104);
  assert.equal(clampKeyboardInset(40, 400), 40);
  assert.equal(clampKeyboardInset(0, 400), 0);
  assert.equal(clampKeyboardInset(80, 0), 0);
});

test("macOS and Windows terminals keep the screen and a reconnect path", () => {
  const app = readFileSync(new URL("../src/lib/terminal/TerminalApp.svelte", import.meta.url), "utf8");
  assert.match(app, /data-chrome="macos"/);
  assert.match(app, /data-chrome="windows"/);
  assert.match(app, /:has\(\.reconnect\)/);
  assert.match(app, /\.tabstrip/);
  assert.equal(app.includes("\u2014"), false);
  assert.equal(app.includes('data-chrome="ios"'), false);
  assert.equal(app.includes('data-chrome="android"'), false);
});

test("editor terminal drawer dresses the xterm pane, not the removed prompt", () => {
  // #409 replaced TerminalPrompt/TerminalOutput with xterm's .xterm-host. The editor drawer
  // kept hiding .keybar and sizing .term-output, so on a coarse pointer the only way to send
  // Enter or Ctrl-C into the PTY was display:none and the real input box got no rule.
  const drawer = readFileSync(new URL("../src/lib/editor/EditorTerminalDrawer.svelte", import.meta.url), "utf8");
  const pane = readFileSync(new URL("../src/lib/terminal/TerminalPane.svelte", import.meta.url), "utf8");

  assert.ok(pane.includes('class="xterm-host"'), "pane must render the xterm input surface");
  assert.ok(drawer.includes(":global(.xterm-host)"), "drawer must size the xterm input surface");
  assert.equal(drawer.includes(":global(.term-output)"), false, "drawer must not size the removed output box");
  assert.equal(/\.keybar\)\s*\{\s*display:\s*none/.test(drawer), false, "drawer must not hide the keybar");
});
