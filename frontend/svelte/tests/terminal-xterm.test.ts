import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import {
  decodeBase64Bytes, createTerminalController, initialTerminalState,
  type TerminalState,
} from "../src/lib/terminal/term-controller.ts";
import { bufferText, matchLabel, searchLines, stepMatch, trimTrailingBlank } from "../src/lib/terminal/term-buffer.ts";
import { applyMods, cursorKeySeq, interceptMods, isPrintable, pastePayload, pressWithMods, ALL_KEYS, NAV_KEYS, CHORD_KEYS } from "../src/lib/terminal/term-keybar.ts";
import { contrastRatio, resolveThemeMode, ansiSlots, DARK_THEME, LIGHT_THEME, themeFor } from "../src/lib/terminal/term-theme.ts";
import { DIR, FakeEventSource as BaseEventSource, b64 } from "./terminal-refactor-fixtures.ts";

// The shared fixture only emits open/data/close; this suite also needs the
// "browser gave up retrying" state, so it extends it locally.
class FakeEventSource extends BaseEventSource {
  emitError(closed: boolean) { this.readyState = closed ? 2 : 0; this.onerror?.(new Event("error")); }
}

test("key bar emits raw VT100 sequences for Esc, Tab, arrows, Home/End and page keys", () => {
  const seq = (label: string) => ALL_KEYS.find((key) => key.label === label)?.seq;
  assert.equal(seq("Esc"), "\x1b");
  assert.equal(seq("Tab"), "\t");
  assert.equal(seq("Enter"), "\r");
  assert.equal(seq("Bksp"), "\x7f");
  assert.equal(seq("Up"), "\x1b[A");
  assert.equal(seq("Down"), "\x1b[B");
  assert.equal(seq("Right"), "\x1b[C");
  assert.equal(seq("Left"), "\x1b[D");
  assert.equal(seq("Home"), "\x1b[H");
  assert.equal(seq("End"), "\x1b[F");
  assert.equal(seq("PgUp"), "\x1b[5~");
  assert.equal(seq("PgDn"), "\x1b[6~");
  assert.equal(seq("^C"), "\x03");
  assert.equal(seq("^Z"), "\x1a");
  assert.equal(seq("^R"), "\x12");
  assert.equal(ALL_KEYS.every((key) => key.seq.length > 0 && key.aria.length > 0), true);
  assert.equal(new Set(ALL_KEYS.map((key) => key.label)).size, ALL_KEYS.length);
  assert.equal(NAV_KEYS.length >= 8, true);
  assert.equal(CHORD_KEYS.length >= 4, true);
});

test("sticky Ctrl/Alt rewrite exactly one printable character and leave sequences intact", () => {
  assert.equal(applyMods("c", true, false), "\x03");
  assert.equal(applyMods("C", true, false), "\x03");
  assert.equal(applyMods("a", false, true), "\x1ba");
  assert.equal(applyMods("1", true, false), "1");
  assert.equal(pressWithMods("c", true, true), "\x1b\x03");
  assert.equal(pressWithMods("\x1b[A", true, false), "\x1b[A");
  assert.equal(pressWithMods("x", false, false), "x");
  assert.deepEqual(interceptMods("c", true, false), { data: "\x03", consumed: true });
  assert.deepEqual(interceptMods("hi", true, false), { data: "hi", consumed: false });
  assert.deepEqual(interceptMods("\x1b", false, true), { data: "\x1b", consumed: false });
  assert.deepEqual(interceptMods("z", false, false), { data: "z", consumed: false });
  assert.equal(isPrintable("x"), true);
  assert.equal(isPrintable("xy"), false);
  assert.equal(isPrintable("\x7f"), false);
});

test("paste normalizes newlines to carriage returns and strips other C0 bytes", () => {
  assert.equal(pastePayload("a\r\nb\nc"), "a\rb\rc");
  assert.equal(pastePayload("ls\x00\x07\tdir"), "ls\tdir");
  assert.equal(pastePayload("plain"), "plain");
});

test("raw PTY bytes decode without a lossy string round-trip", () => {
  assert.deepEqual([...decodeBase64Bytes(b64("\x1b[2J\x1b[?25l"))], [27, 91, 50, 74, 27, 91, 63, 50, 53, 108]);
  const splitUtf8 = Buffer.from([0xe2, 0x9c, 0x93]).toString("base64");
  assert.deepEqual([...decodeBase64Bytes(splitUtf8)], [0xe2, 0x9c, 0x93]);
  assert.deepEqual([...decodeBase64Bytes("!!!not-base64!!!")], []);
  assert.deepEqual([...decodeBase64Bytes("   ")], []);
});

test("controller forwards raw stream chunks verbatim and batches input in order", async () => {
  const chunks: string[] = [];
  const states: TerminalState[] = [];
  const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
  const sources: FakeEventSource[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    requests.push({ url, body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
    return url.endsWith("/open") ? Response.json({ id: `pty-${sources.length + 1}` }) : Response.json({ ok: true });
  };
  const ctrl = createTerminalController((state) => states.push(state), {
    fetcher,
    bridge: { surface: "web", apiBaseOrigin: null },
    createEventSource: () => { const es = new FakeEventSource(); sources.push(es); return es; },
    onChunk: (bytes) => chunks.push(new TextDecoder().decode(bytes)),
  });

  assert.deepEqual(initialTerminalState(), { status: "idle", sessionId: null, exitCode: null, error: null, errorStatus: null });

  ctrl.setSize(132, 43);
  ctrl.setSize(1, 1);
  await ctrl.connect("/srv/app");
  assert.deepEqual(requests[0].body, { cols: 132, rows: 43, cwd: "/srv/app" });
  sources[0].emitOpen();
  assert.equal(states.at(-1)?.status, "connected");

  // Alternate-screen, cursor addressing and SGR must survive untouched.
  sources[0].emitEvent("data", b64("\x1b[?1049h\x1b[2J\x1b[H\x1b[7mSTATUS\x1b[0m\r\n"));
  assert.deepEqual(chunks, ["\x1b[?1049h\x1b[2J\x1b[H\x1b[7mSTATUS\x1b[0m\r\n"]);

  await Promise.all([ctrl.sendRaw("v"), ctrl.sendRaw("i"), ctrl.sendRaw("m"), ctrl.sendLine(":q!")]);
  const bodies = requests.filter((request) => request.url.endsWith("/input")).map((request) => request.body);
  assert.equal(bodies.map((body) => body.data).join(""), "vim:q!\r");
  assert.equal(bodies.every((body) => body.id === "pty-1"), true);
  // Serialized delivery: never more requests than sendRaw calls, never out of order.
  assert.ok(bodies.length >= 1 && bodies.length <= 4, `expected 1..4 input requests, got ${bodies.length}`);
  await ctrl.resize(100, 30);
  assert.deepEqual(requests.at(-1)?.body, { id: "pty-1", cols: 100, rows: 30 });
  await ctrl.resize(1, 1);
  assert.deepEqual(requests.at(-1)?.body, { id: "pty-1", cols: 100, rows: 30 });

  sources[0].emitEvent("exit", "0");
  assert.equal(states.at(-1)?.status, "closed");
  assert.equal(states.at(-1)?.exitCode, 0);
  assert.equal(sources[0].closed, true);

  // A reconnect opens a fresh server session; the exited one needs no close.
  await ctrl.connect();
  assert.equal(requests.filter((request) => request.url.endsWith("/open")).length, 2);
  sources[1].emitOpen();
  sources[1].emitError(true);
  assert.equal(states.at(-1)?.status, "error");
  assert.match(String(states.at(-1)?.error), /Reconnect/);

  const before = states.length;
  ctrl.dispose();
  sources[1].emitEvent("data", b64("ignored after dispose"));
  assert.equal(states.length, before);
  assert.equal(chunks.length, 1);
});

test("controller surfaces input failures instead of silently dropping keystrokes", async () => {
  const states: TerminalState[] = [];
  const sources: FakeEventSource[] = [];
  const ctrl = createTerminalController((state) => states.push(state), {
    fetcher: async (input) => (String(input).endsWith("/open")
      ? Response.json({ id: "pty-1" })
      : Response.json({ error: "nope" }, { status: 500 })),
    bridge: { surface: "web", apiBaseOrigin: null },
    createEventSource: () => { const es = new FakeEventSource(); sources.push(es); return es; },
  });
  await ctrl.connect();
  sources[0].emitOpen();
  await ctrl.sendRaw("x");
  assert.equal(states.at(-1)?.status, "connected");
  assert.match(String(states.at(-1)?.error), /terminal service error \(500\)/);
  assert.equal(states.at(-1)?.errorStatus, 500);
  ctrl.dispose();
});

test("a stream that never opens becomes an error, and a retry of an opened stream may stay connecting", async () => {
  const states: TerminalState[] = [];
  const sources: FakeEventSource[] = [];
  const ctrl = createTerminalController((state) => states.push(state), {
    fetcher: async (input) => (String(input).endsWith("/open") ? Response.json({ id: "pty-1" }) : Response.json({ ok: true })),
    bridge: { surface: "web", apiBaseOrigin: null },
    createEventSource: () => { const es = new FakeEventSource(); sources.push(es); return es; },
  });
  await ctrl.connect();
  sources[0].emitError(false);
  assert.equal(states.at(-1)?.status, "error");
  assert.match(String(states.at(-1)?.error), /Reconnect/);
  assert.equal(String(states.at(-1)?.error).includes("\u2014"), false);
  assert.equal(sources[0].closed, true);

  await ctrl.connect();
  sources[1].emitOpen();
  assert.equal(states.at(-1)?.status, "connected");
  sources[1].emitError(false);
  assert.equal(states.at(-1)?.status, "connecting");
  sources[1].emitOpen();
  assert.equal(states.at(-1)?.status, "connected");
  ctrl.dispose();
});

test("buffer search spans lines, cycles with wraparound and trims copy tails", () => {
  const lines = ["error: one", "ok", "  error: two", "", ""];
  assert.deepEqual(searchLines(lines, "ERROR"), [
    { line: 0, start: 0, length: 5 },
    { line: 2, start: 2, length: 5 },
  ]);
  assert.deepEqual(searchLines(lines, "   "), []);
  assert.equal(searchLines(lines, "error", 1).length, 1);
  assert.equal(stepMatch(-1, 2, 1), 0);
  assert.equal(stepMatch(1, 2, 1), 0);
  assert.equal(stepMatch(0, 2, -1), 1);
  assert.equal(stepMatch(0, 0, 1), -1);
  assert.equal(matchLabel(0, 3), "1 of 3");
  assert.equal(matchLabel(-1, 0), "No matches");
  assert.equal(bufferText(lines), "error: one\nok\n  error: two");
  assert.deepEqual(trimTrailingBlank([]), []);
});

test("theme follows explicit data-theme first, then the OS preference", () => {
  assert.equal(resolveThemeMode("dark", false), "dark");
  assert.equal(resolveThemeMode("light", true), "light");
  assert.equal(resolveThemeMode(undefined, true), "dark");
  assert.equal(resolveThemeMode(null, false), "light");
  assert.equal(themeFor("dark"), DARK_THEME);
  assert.equal(themeFor("light"), LIGHT_THEME);
});

test("both xterm palettes clear WCAG AA against their own background", () => {
  for (const theme of [LIGHT_THEME, DARK_THEME]) {
    for (const slot of ansiSlots(theme)) {
      const ratio = contrastRatio(slot.color, theme.background);
      assert.ok(ratio >= 4.5, `${slot.name} ${slot.color} on ${theme.background} is only ${ratio.toFixed(2)}:1`);
    }
    assert.ok(contrastRatio(theme.foreground, theme.background) >= 7);
  }
  assert.throws(() => contrastRatio("nope", "#ffffff"));
});

test("terminal modules import cleanly without window/document (SSR + node test safety)", async () => {
  assert.equal(typeof (globalThis as { window?: unknown }).window, "undefined");
  assert.equal(typeof (globalThis as { document?: unknown }).document, "undefined");
  const xterm = await import("../src/lib/terminal/term-xterm.ts");
  assert.equal(typeof xterm.createXtermSession, "function");
  assert.equal(xterm.documentThemeMode(), "light");
  const stop = xterm.watchTheme(() => { throw new Error("must not fire without a DOM"); });
  assert.equal(typeof stop, "function");
  stop();
});

test("terminal sources keep the emulator dynamic and obey the repo UI gates", () => {
  const files = readdirSync(DIR).filter((name) => /\.(ts|svelte)$/.test(name));
  assert.ok(files.includes("TerminalApp.svelte"));
  assert.ok(files.includes("TerminalPane.svelte"));
  assert.ok(files.includes("TerminalKeyBar.svelte"));
  for (const name of files) {
    const source = readFileSync(new URL(name, DIR), "utf8");
    assert.equal(source.includes("{@html"), false, `${name} uses {@html}`);
    assert.equal(/\bwindow\.(confirm|alert|prompt)\s*\(/.test(source), false, `${name} uses a native dialog`);
    assert.equal(/\b(localStorage|sessionStorage)\./.test(source), false, `${name} uses web storage`);
    assert.equal(source.includes("\u2014"), false, `${name} contains an em dash`);
    assert.equal(source.split("\n").every((line) => line.length <= 400), true, `${name} has a >400-char line`);
  }
  // A static import of the emulator would crash SSR: it must stay dynamic.
  const xtermSource = readFileSync(new URL("term-xterm.ts", DIR), "utf8");
  assert.equal(/^import .*@xterm/m.test(xtermSource), false);
  assert.match(xtermSource, /import\("@xterm\/xterm"\)/);
  assert.match(xtermSource, /import\("@xterm\/addon-fit"\)/);
  const paneSource = readFileSync(new URL("TerminalPane.svelte", DIR), "utf8");
  assert.equal(/from "@xterm\/xterm"/.test(paneSource), false, "the pane must not import the emulator directly");
  assert.match(paneSource, /from "\.\/term-xterm"/);
  // `lines()` hands out absolute buffer rows; xterm's select() takes the same
  // space. Subtracting viewportY there put the highlight on the wrong line.
  assert.equal(/select:.*viewportY/.test(xtermSource), false, "select() must not translate the row");
  assert.match(xtermSource, /select: \(line, start, length\) => term\.select\(start, line, length\)/);
  assert.match(xtermSource, /preventScroll: true/);
  assert.match(paneSource, /watchElementKeyboard/);
  assert.match(paneSource, /onkeyboard=\{toggleKeyboard\}/);
  const sessionBar = readFileSync(new URL("TerminalSessionBar.svelte", DIR), "utf8");
  assert.match(sessionBar, /Show keyboard/);
  assert.match(sessionBar, /Tap to show keyboard/);
  const keybar = readFileSync(new URL("TerminalKeyBar.svelte", DIR), "utf8");
  assert.match(keybar, /class:open/);
  const sveltePackage = readFileSync(new URL("../package.json", import.meta.url), "utf8");
  assert.match(sveltePackage, /"@xterm\/xterm"/);
  assert.match(sveltePackage, /"@xterm\/addon-fit"/);
});

test("key bar arrows follow the application cursor mode of vim, less and friends", () => {
  assert.equal(cursorKeySeq("\x1b[A", true), "\x1bOA");
  assert.equal(cursorKeySeq("\x1b[F", true), "\x1bOF");
  assert.equal(cursorKeySeq("\x1b[A", false), "\x1b[A");
  assert.equal(cursorKeySeq("\x1b[5~", true), "\x1b[5~");
});
