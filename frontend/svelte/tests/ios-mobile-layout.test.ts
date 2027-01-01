import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(resolve(ROOT, rel), "utf8");

test("iOS shell locks mobile viewport and gates bezel-only chrome", () => {
  const ios = read("src/lib/shell/IosHomeScreen.svelte") + read("src/lib/shell/IosStatusBar.svelte");
  const chrome = read("src/lib/shell/os-chrome.css");

  assert.match(chrome, /\.workspace:is\(\[data-chrome="ios"\],\s*\[data-chrome="android"\]\)/);
  assert.match(chrome, /var\(--mso-visual-vh,\s*100dvh\)/);
  assert.match(chrome, /\.workspace \.win-body\.edge-to-edge > section:is\(\.terminal-shell/);

  assert.match(ios, /\{#if isPhoneBezel\}\s*<div class="ios-dynamic-island"/);
  assert.match(ios, /\{#if isFramed\}\s*<time class="header-clock ios-time"/);
  assert.match(ios, /class:is-fluid=\{!isFramed\}/);
  assert.match(ios, /class:is-native-app-spacer=\{!isFramed && showingWindows\}/);
  assert.match(ios, /target\.classList\.contains\("win-body"\)/);
  assert.doesNotMatch(ios, /\.ios-shell\s*\{[^}]*padding-top:\s*env\(safe-area-inset-top\)/);
  assert.doesNotMatch(ios, /\.ios-shell\s*\{[^}]*min-height:\s*100dvh/);
});

test("Settings iOS stack renders a single header and scoped section stylesheets", () => {
  const settings = read("src/lib/settings/SettingsApp.svelte");
  const settingsCss = read("src/lib/settings/SettingsApp.css");
  const updateCard = read("src/lib/settings/SoftwareUpdateCard.svelte");
  const auditCard = read("src/lib/settings/AuditLogCard.svelte");
  const accountCard = read("src/lib/auth/AccountOnboardingCard.svelte");
  const a2aCss = read("src/lib/settings/A2ASection.css");
  const infraCss = read("src/lib/infra/InfrastructureView.css");

  assert.doesNotMatch(settings, /<h1 class="ios-large-title">\{activeMeta\.label\}<\/h1>/);
  assert.doesNotMatch(settingsCss, /\.ios-large-title,\s*\.ios-detail-pane h2/);
  assert.match(updateCard, /<h2 id="software-update-title" class="app-title">/);
  assert.match(auditCard, /<h2 id="audit-log-title" class="app-title">/);
  assert.match(accountCard, /<h2 id="account-onboarding-title" class="app-title">/);
  assert.doesNotMatch(a2aCss, /^\s*button\s*\{/m);
  assert.doesNotMatch(infraCss, /^\s*section\s*\{/m);
});

test("Mobile productivity and utility apps avoid clipped grids and stale insets", () => {
  const editorCss = read("src/lib/editor/CodeEditorApp.css");
  const editorSvelte = read("src/lib/editor/CodeEditorApp.svelte");
  const filesIos = read("src/lib/files/files-ios.css");
  const devices = read("src/lib/DevicesPanel.svelte");
  const appBar = read("src/lib/shell/MobileAppBar.svelte");

  assert.match(editorSvelte, /bind:clientWidth=\{editorWidth\}/);
  assert.match(editorSvelte, /explorerPreference \?\? editorWidth > 640/);
  assert.doesNotMatch(editorSvelte, /window\.innerWidth/);
  assert.match(editorCss, /@container feature \(max-width: 640px\)\s*\{[^@]*\.ide-body\.with-sidebar \.ide-main\s*\{\s*display:\s*none/);
  assert.match(editorSvelte, /onOpenFile=\{\(p\) => \{ if \(editorWidth <= 640\) explorerPreference = false/);
  assert.doesNotMatch(filesIos, /calc\(118px \+ env\(safe-area-inset-bottom\)\)/);
  assert.match(devices, /<dialog class="feature-dialog access-dialog"/);
  assert.match(read("src/lib/devices.css"), /@container feature [^{]+\{[^@]*?\.access-name strong,[^}]*white-space: normal/);
  assert.match(appBar, /border-radius:\s*20px/);
});

test("the measured iOS demo banner consumes the device top inset once", () => {
  const root = read("src/lib/shell/WorkspaceRoot.svelte");
  const banner = read("src/lib/demo/DemoBanner.svelte");
  const status = read("src/lib/shell/IosStatusBar.svelte");
  assert.ok(root.includes('reserveInset={resolvedChrome === "ios"}'));
  assert.ok(root.includes('style:--ios-status-inset={DEMO_ACTIVE && bannerHeight > 0 ? "0px" : undefined}'));
  assert.ok(banner.includes('class:reserve-inset={reserveInset}'));
  assert.match(banner, /\.demo-banner\.reserve-inset\s*\{[^}]*env\(safe-area-inset-top, 0px\)/);
  assert.ok(status.includes('--safe-top: var(--ios-status-inset, env(safe-area-inset-top, 0px))'));
});
