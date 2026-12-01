#!/usr/bin/env node
// UX affordance parity gate: v1 reference tree vs the current tree.
//
// Four v1 shell/Settings affordances vanished in the Svelte rewrite and nothing failed,
// because no check compared the two surfaces. `check-features.mjs` only asserts that a v2
// module HAS a contract; it cannot tell that a v1 control lost its owner.
//
// The contract is the explicit table below. A side is observable when a glob matches a
// non-test source file that also contains the marker (literal alternation `a|b`, so test
// fixtures can materialise it). v2 paths differ because the frontend moved from
// `frontend/slices` to `frontend/svelte/src/lib`.
//
//   both  → observable in the reference tree AND here: PASS.
//   gap   → documented, still-open v1-only affordance: FAIL, `reason` names what is
//           missing. Closing it means promoting the row to `both`.
//
// Limits: this proves an affordance still has a source owner. It does not prove the control
// renders, is reachable, or behaves the same. Marker drift surfaces as `stale-row` /
// `stale-gap`, never as a silent pass.
//
//   --v1 <dir> compare · --json scripted · --report-only exit 0 · --table <file> replace
//   --plan dump table. Exit codes: 0 parity, 1 regression / open gap / stale row, 2
//   unusable tree or table. Exit 2 must never be read as "parity". Opt-in on purpose: not
//   in `bun run check`, so a wrong or missing reference path cannot redden the main pipeline.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SKIP_DIRS = new Set(["node_modules", ".git", ".svelte-kit", "build", "coverage", "target", "dist", ".turbo", ".cache", "test-results"]);
const TEST_FILE = /(\.test\.|\.spec\.|__tests__|\.test-)/;
const SOURCE_FILE = /\.(svelte|ts|tsx|js|jsx|mjs|css)$/;
const list = (/** @type {string|string[]} */ value) => (Array.isArray(value) ? value : [value]);
const both = (id, summary, v1g, v1m, v2g, v2m) => ({ id, summary, v1: { globs: list(v1g), marker: v1m }, v2: { globs: list(v2g), marker: v2m } });
const gap = (id, summary, v1g, v1m, v2g, v2m, reason) => ({ ...both(id, summary, v1g, v1m, v2g, v2m), expect: "v1-only", reason });

/** The affordance table: one row per v1 control that must keep an owner in v2.
 *  @type {Array<{ id: string, summary: string, v1: { globs: string[], marker?: string }, v2: { globs: string[], marker?: string }, expect?: "both"|"v1-only", reason?: string }>} */
export const AFFORDANCES = [
  // shell chrome
  both("shell.command-palette", "Ctrl/Cmd+K command palette", ["frontend/slices/appshell/features/search/**/*.tsx", "frontend/slices/appshell/lib/shortcuts.ts"], "palette", ["frontend/svelte/src/lib/shell/CommandPalette.svelte", "frontend/svelte/src/lib/shell/command-palette.ts"], "palette"),
  both("shell.shortcut-help", "Keyboard shortcut reference overlay", "frontend/slices/appshell/features/shortcut-help/**/*.tsx", "shortcut", "frontend/svelte/src/lib/shell/ShortcutHelp.svelte", "shortcut"),
  both("shell.lock-screen", "Lock the workspace screen", "frontend/slices/appshell/features/lock-screen/components/lock-screen.tsx", "lock", "frontend/svelte/src/lib/shell/LockScreen.svelte", "lock"),
  both("shell.force-quit", "Force quit running windows", "frontend/slices/appshell/features/force-quit/force-quit.tsx", "Force quit|force quit", "frontend/svelte/src/lib/shell/ForceQuitModal.svelte", "Force quit|force quit"),
  both("shell.control-center", "Control Center tiles", "frontend/slices/appshell/features/control-center/components/control-center.tsx", "Control Center|control center", "frontend/svelte/src/lib/shell/ControlCenter.svelte", "Control Center|control center"),
  both("shell.mission-control", "All open windows in one overview", "frontend/slices/appshell/components/shells/window-overview.tsx", "overview", "frontend/svelte/src/lib/shell/MissionControl.svelte", "Mission Control|mission control"),
  both("shell.launchpad", "Full-screen app launcher", "frontend/slices/appshell/components/app-launcher.tsx", "Launchpad|launchpad", "frontend/svelte/src/lib/shell/LaunchpadModal.svelte", "Launchpad|launchpad"),
  both("shell.dock", "Desktop dock of openable apps", "frontend/slices/appshell/components/dock.tsx", "dock", "frontend/svelte/src/lib/shell/MacosDock.svelte", "dock"),
  both("shell.desktop-icons", "Desktop icon surface", "frontend/slices/appshell/features/desktop-icons/desktop-icons.tsx", "desktop", "frontend/svelte/src/lib/shell/DesktopIcons.svelte", "desktop"),
  both("shell.context-menu", "Right-click context menu", "frontend/slices/appshell/components/shells/context-menu.tsx", "context", "frontend/svelte/src/lib/shell/ContextMenu.svelte", "context"),
  both("shell.clipboard", "Clipboard history panel", "frontend/slices/appshell/features/clipboard/components/clipboard-panel.tsx", "clipboard", "frontend/svelte/src/lib/shell/ClipboardPanel.svelte", "clipboard"),
  both("shell.inspector", "Inspector panel for the focused window", "frontend/slices/appshell/features/inspector/components/inspector.tsx", "inspector", "frontend/svelte/src/lib/shell/InspectorPanel.svelte", "inspector"),
  both("shell.skip-link", "Skip-to-content link before shell chrome", "app/os-root.tsx", "Skip to", "frontend/svelte/src/lib/shell/WorkspaceRoot.svelte", "skip-link|Skip to"),
  both("shell.windows-start-menu", "Windows shell start menu", "frontend/slices/appshell/components/shells/windows/start-menu.tsx", "start", "frontend/svelte/src/lib/shell/WindowsStartMenu.svelte", "start"),
  both("shell.windows-taskbar", "Windows shell taskbar", "frontend/slices/appshell/components/shells/windows/taskbar.tsx", "taskbar", "frontend/svelte/src/lib/shell/WindowsTaskbar.svelte", "taskbar"),
  both("shell.windows-run-dialog", "Windows Run dialog", "frontend/slices/appshell/components/shells/windows/run-dialog.tsx", "run", "frontend/svelte/src/lib/shell/WindowsRunDialog.svelte", "run"),
  both("shell.mobile-home", "iOS/Android home screen chrome", ["frontend/slices/appshell/components/shells/ios/ios-home-chrome.tsx", "frontend/slices/appshell/components/shells/android/android-shell.tsx"], "home", ["frontend/svelte/src/lib/shell/IosHomeScreen.svelte", "frontend/svelte/src/lib/shell/AndroidShell.svelte"], "home"),
  // v1 affordances with no v2 owner (open gaps)
  gap("shell.app-switcher", "Cmd+Tab app switcher overlay", "frontend/slices/appshell/components/app-switcher.tsx", "switch", "frontend/svelte/src/lib/shell/AppSwitcher.svelte", "switch", "No v2 component. AppleDeviceSwitcher switches device previews, not windows."),
  gap("shell.hot-corners", "Screen hot corners triggering shell actions", "frontend/slices/appshell/components/hot-corners.tsx", "corner", ["frontend/svelte/src/lib/shell/HotCorners.svelte", "frontend/svelte/src/lib/shell/hot-corners.ts"], "corner", "Deferred with the Tier 2 shell list in docs/progress; no v2 hot-corner owner."),
  gap("shell.notification-center", "Notification history, distinct from toasts", "frontend/slices/appshell/components/notification-center.tsx", "notification", "frontend/svelte/src/lib/shell/NotificationCenter.svelte", "notification", "v2 keeps NotificationToast only; no history surface."),
  gap("shell.server-connection-status", "Live/mock server connection pill", "frontend/slices/os-shell/server-connection-status.tsx", "Server connection mode", ["frontend/svelte/src/lib/shell/ServerConnectionStatus.svelte", "frontend/svelte/src/lib/shell/server-connection-status.ts"], "Server connection mode|connection mode", "v1 mounted serverConnectionStatusFeature; v2 has no equivalent status affordance."),
  gap("shell.theme-quick-picker", "Menu-bar theme preset switcher", "frontend/slices/os-shell/theme-quick-picker.tsx", "Theme presets|preset", ["frontend/svelte/src/lib/shell/ThemeQuickPicker.svelte", "frontend/svelte/src/lib/shell/theme-quick-picker.ts"], "Theme presets", "v2 exposes presets only inside Settings (ThemePresetGallery)."),
  gap("settings.live-wallpaper", "Live wallpaper picker (TSX or sandboxed HTML)", "frontend/slices/os-settings/components/live-wallpaper-rows.tsx", "Live wallpaper", ["frontend/svelte/src/lib/settings/LiveWallpaperRows.svelte", "frontend/svelte/src/lib/shell/live-wallpaper.ts"], "Live wallpaper|liveWallpaper", "Wallpaper ids survive; liveWallpaper has no v2 writer or reader."),
  gap("shell.widget-picker", "Widget picker for adding/removing widgets", "frontend/slices/appshell/features/widgets/components/widget-picker.tsx", "widget", "frontend/svelte/src/lib/shell/WidgetPicker.svelte", "widget", "DesktopWidgets renders a fixed stack; no add/remove affordance in v2."),
  // widgets, notifications
  both("shell.desktop-widgets", "Desktop widget stack behind windows", "frontend/slices/appshell/features/widgets/components/desktop-widgets.tsx", "widget", "frontend/svelte/src/lib/shell/DesktopWidgets.svelte", "widget"),
  both("shell.widget-bar", "Mobile widget bar above the home screen", "frontend/slices/appshell/features/widgets/components/mobile-widgets.tsx", "widget", "frontend/svelte/src/lib/shell/WidgetsBar.svelte", "widget"),
  both("shell.toasts", "Transient notification toasts", "frontend/slices/appshell/features/notifications/components/toast-host.tsx", "toast", "frontend/svelte/src/lib/shell/NotificationToast.svelte", "toast"),
  // appearance and accessibility
  both("a11y.font-scale", "Font scale control", "frontend/slices/os-settings/components/theme-section.tsx", "fontScale|font scale", "frontend/svelte/src/lib/shell/ShellSettingsApp.svelte", "fontScale|font scale"),
  both("a11y.high-contrast", "High contrast toggle", ["frontend/slices/os-settings/components/theme-section.tsx", "frontend/slices/os-settings/components/appearance-section.tsx"], "highContrast|High contrast|high contrast", "frontend/svelte/src/lib/settings/SettingsApp.svelte", "highContrast|high contrast"),
  both("a11y.reduce-transparency", "Reduce transparency toggle", "frontend/slices/os-settings/components/appearance-section.tsx", "reduceGlass|reduce transparency", "frontend/svelte/src/lib/settings/SettingsApp.svelte", "reduceGlass|reduce transparency"),
  both("shell.wallpaper-picker", "Wallpaper selection", "frontend/slices/appshell/components/wallpaper.tsx", "wallpaper", "frontend/svelte/src/lib/shell/wallpaper-store.ts", "wallpaper"),
  both("settings.theme-presets", "Theme preset gallery in Settings", "frontend/slices/os-settings/components/theme-section.tsx", "preset", "frontend/svelte/src/lib/settings/ThemePresetGallery.svelte", "preset"),
  // Settings journeys
  both("settings.browser-backup", "Browser backup export/import", "frontend/slices/os-settings/components/backup-section.tsx", "backup", "frontend/svelte/src/lib/settings/BrowserBackupCard.svelte", "backup"),
  both("settings.software-update", "Software update status and manual update", "frontend/slices/os-settings/components/update-section.tsx", "update", "frontend/svelte/src/lib/settings/SoftwareUpdateCard.svelte", "update"),
  both("settings.a2a", "Agent-to-agent peers, policy, activity", "frontend/slices/os-settings/components/a2a-section.tsx", "a2a", "frontend/svelte/src/lib/settings/A2ASection.svelte", "a2a"),
  both("settings.quicklinks", "Quicklinks editor", "frontend/slices/os-settings/components/quicklinks-section.tsx", "quicklink", "frontend/svelte/src/lib/settings/SettingsApp.svelte", "quicklink"),
  both("settings.mcp", "MCP servers, toolsets, scopes", ["frontend/slices/os-settings/components/mcp-section.tsx", "frontend/slices/os-settings/components/mcp-audit-section.tsx"], "MCP|mcp", "frontend/svelte/src/lib/settings/McpSection.svelte", "MCP|mcp"),
  both("settings.cleanup", "Cleanup preview and apply", "frontend/slices/os-settings/components/cleanup-section.tsx", "cleanup|Cleanup", "frontend/svelte/src/lib/settings/SystemSection.svelte", "cleanup|Cleanup"),
  both("settings.auto-lock", "Auto-lock minutes preference", "frontend/slices/os-settings/components/auto-lock-row.tsx", "auto", "frontend/svelte/src/lib/settings/AutoLockCard.svelte", "auto"),
  both("settings.account-password", "Account password rotation", "frontend/slices/os-settings/components/account-password-card.tsx", "password", "frontend/svelte/src/lib/auth/AccountOnboardingCard.svelte", "password|Password"),
  both("settings.devices", "Device approval and pairing", "frontend/slices/os-settings/components/devices-host-card.tsx", "device", "frontend/svelte/src/lib/DevicesPanel.svelte", "device|Device"),
];

/** Minimal glob: `**` spans directories, `*` and `?` stay inside one segment. */
export function globToRegExp(pattern) {
  let out = "^";
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === "*" && pattern[i + 1] === "*") { i += 1; if (pattern[i + 1] === "/") i += 1; out += "(?:.*/)?"; }
    else if (ch === "*") out += "[^/]*";
    else if (ch === "?") out += "[^/]";
    else out += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`${out}$`);
}

function walk(dir, base = dir, out = []) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, base, out);
    else out.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return out;
}

const scanTree = (root) => ({ root, files: walk(root).filter((f) => SOURCE_FILE.test(f) && !TEST_FILE.test(f)), text: new Map() });

function readText(tree, relativePath) {
  if (!tree.text.has(relativePath)) {
    try { tree.text.set(relativePath, readFileSync(path.join(tree.root, relativePath), "utf8")); }
    catch { tree.text.set(relativePath, ""); }
  }
  return tree.text.get(relativePath);
}

/** Observe one side of a row: matched files, and whether the marker is there. */
function observe(tree, /** @type {{globs: string[], marker?: string}} */ spec) {
  const matched = [];
  for (const pattern of spec.globs) {
    const re = globToRegExp(pattern);
    for (const file of tree.files) if (re.test(file) && !matched.includes(file)) matched.push(file);
  }
  if (matched.length === 0) return { found: false, matched };
  if (!spec.marker) return { found: true, matched };
  const marker = new RegExp(spec.marker, "i");
  return { found: matched.some((file) => marker.test(readText(tree, file))), matched };
}

/** Compare the two trees. Pure so the test can drive it with fixtures.
 *  @param {{ v1Root: string, v2Root?: string, rows?: Array<Record<string, any>> }} options */
export function evaluate({ v1Root, v2Root = ROOT, rows = AFFORDANCES }) {
  const v1 = scanTree(v1Root);
  const v2 = scanTree(v2Root);
  const failures = [], gaps = [], passing = [];
  for (const entry of rows) {
    const before = observe(v1, entry.v1);
    const after = observe(v2, entry.v2);
    if (entry.expect === "v1-only") {
      if (!before.found) failures.push({ kind: "stale-gap", id: entry.id, detail: "the reference tree no longer shows this affordance; drop or fix the row" });
      else if (after.found) failures.push({ kind: "closed-gap", id: entry.id, detail: `v2 now owns ${after.matched[0]}; promote expect to "both"` });
      else {
        gaps.push({ id: entry.id, summary: entry.summary, reason: entry.reason });
        failures.push({ kind: "open-gap", id: entry.id, detail: `${entry.summary} — ${entry.reason}` });
      }
    } else if (!before.found) {
      failures.push({ kind: "stale-row", id: entry.id, detail: `not observable in the reference tree (${entry.v1.globs.join(", ")}); the entry or its marker is stale` });
    } else if (!after.found) {
      failures.push({ kind: "missing", id: entry.id, detail: `${entry.summary} — v1 owner ${before.matched[0]}; no v2 owner matched ${entry.v2.globs.join(", ")}` });
    } else passing.push(entry.id);
  }
  return { passing, gaps, failures, rows: rows.length };
}

const looksLikeV1Tree = (root) => existsSync(path.join(root, "frontend/slices")) || existsSync(path.join(root, "app/os-root.tsx"));
const FLAGS = { "--json": "json", "--plan": "plan", "--verbose": "verbose", "--report-only": "reportOnly" };
const VALUES = { "--v1": "v1Root", "--v2": "v2Root", "--table": "table" };

function parseArgs(argv) {
  const args = { v1Root: null, v2Root: ROOT, json: false, plan: false, verbose: false, reportOnly: false, table: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (VALUES[arg]) args[VALUES[arg]] = argv[++i];
    else if (FLAGS[arg]) args[FLAGS[arg]] = true;
    else if (!arg.startsWith("-") && !args.v1Root) args.v1Root = arg;
    else throw new Error(`unknown argument: ${arg}`);
  }
  return args;
}

/** `--table` REPLACES the shipped table so a caller can gate another surface inventory. */
async function loadRows(tablePath) {
  if (!tablePath) return AFFORDANCES;
  const rows = (await import(path.resolve(tablePath))).AFFORDANCES;
  if (!Array.isArray(rows)) throw new Error(`${tablePath} must export an AFFORDANCES array`);
  return rows;
}

async function main() {
  let args, rows;
  try {
    args = parseArgs(process.argv.slice(2));
    rows = await loadRows(args.table);
  } catch (error) {
    console.error(`ux-parity: ${error.message}`);
    process.exitCode = 2;
    return;
  }
  if (args.plan) return void process.stdout.write(`${JSON.stringify(rows, null, 2)}\n`);
  if (!args.v1Root) {
    console.error("usage: node scripts/ux-parity.mjs --v1 <v1-tree> [--v2 <tree>] [--json] [--table <file>] [--report-only]");
    return void (process.exitCode = 2);
  }
  const v1Root = path.resolve(args.v1Root);
  const v2Root = path.resolve(args.v2Root);
  if (!existsSync(v1Root)) return void console.error(`ux-parity: reference tree not found: ${v1Root}`), (process.exitCode = 2);
  if (!looksLikeV1Tree(v1Root)) return void console.error(`ux-parity: ${v1Root} does not look like an MSO v1 tree (no frontend/slices, no app/os-root.tsx)`), (process.exitCode = 2);

  const result = evaluate({ v1Root, v2Root, rows });
  const ok = result.failures.length === 0;
  process.exitCode = ok || args.reportOnly ? 0 : 1;
  if (args.json) return void process.stdout.write(`${JSON.stringify({ v1: v1Root, v2: v2Root, rows: result.rows, passing: result.passing.length, gaps: result.gaps, failures: result.failures, ok }, null, 2)}\n`);
  if (args.verbose) for (const id of result.passing) console.log(`ok        ${id}`);
  for (const failure of result.failures) {
    const line = `${failure.kind.padEnd(10)}${failure.id} — ${failure.detail}`;
    if (failure.kind === "open-gap") console.log(line);
    else console.error(line);
  }
  const summary = `${result.passing.length}/${result.rows} matched, ${result.gaps.length} open gap(s), ${result.failures.length - result.gaps.length} regression(s)`;
  (ok || args.reportOnly ? console.log : console.error)(`ux-parity: ${summary}${args.reportOnly ? " (report-only)" : ""}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
