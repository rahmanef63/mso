// Window shell regressions: independent checks for shell bugs that users see at
// 1280x800 with a synthetic owner fixture.
//
// Each check owns its own page, so one broken behaviour does not hide the next one.
// The suite fails closed and reports every check, then exits non-zero if any failed.
// It also refuses to run against a build that does not match HEAD.
//
// Contract covered here:
//   1. The floating Apple device switcher is gone from the desktop shell.
//   2. Feature roots render flat inside the window body: Devices has no painted box,
//      Files is edge-to-edge, both roots are direct children of .win-body, and
//      edge-to-edge apps such as Workflows and Memory Graph keep their root padding.
//   3. Minimize really hides the window frame and the dock/taskbar chip restores it.
//   4. Desktop icon art is a transparent frame filled by its image.
//   4b. Brand-backed art keeps its rounded plate and shadow.
//   4c. Windows artwork scales its visible glyph to fill the art.
//   5. Dragging a desktop widget persists the enabled order and survives a reload.
//   5b. The widget drop indicator names the insertion edge.
//   6. Dragging a desktop icon persists its place and survives a reload.
//   7. Dropping the first icon on the last moves it to that spot and does not open a window.
//   8. Widget ArrowDown moves twice and keeps focus on the same grip.
//   9. Shift plus an arrow nudges an icon, keeps focus, and reports a blocked store.
//   10. A single widget hides the reorder grip.
//
// Helpers live in window-shell-fixtures.mjs and window-shell-drag.mjs, and the checks are
// split across window-shell-checks-{flat,drag,icons,keyboard}.mjs so each file stays under
// the architecture line ratchets.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { launchChromium } from "./_browser-launch.mjs";
import { createFixtureBackend, freeLoopbackPort, seed } from "./window-shell-fixtures.mjs";
import { runFlatChecks } from "./window-shell-checks-flat.mjs";
import { runDragChecks } from "./window-shell-checks-drag.mjs";
import { runIconChecks } from "./window-shell-checks-icons.mjs";
import { runKeyboardChecks } from "./window-shell-checks-keyboard.mjs";
import { runChangeOsChecks } from "./window-shell-checks-change-os.mjs";
import { runSurfaceChecks } from "./window-shell-checks-surfaces.mjs";
import { runMenuChecks } from "./window-shell-checks-menus.mjs";
import { runWindowOwnershipChecks } from "./window-shell-checks-window-ownership.mjs";
import { runPanelLayoutChecks } from "./window-shell-checks-panel-layout.mjs";
import { runSettingsModelsChecks } from "./window-shell-checks-settings-models.mjs";
import { runOperationsChecks } from "./window-shell-checks-operations.mjs";
import { runDesktopActionChecks } from "./window-shell-checks-actions.mjs";
import { runMotionChecks } from "./window-shell-checks-motion.mjs";
import { runFocusChecks } from "./window-shell-checks-focus.mjs";
import { runLauncherChecks } from "./window-shell-checks-launchers.mjs";
import { runInteractionChecks } from "./window-shell-checks-interactions.mjs";

const buildMeta = JSON.parse(readFileSync("build/build-meta.json", "utf8"));
// Two producers write this file: public-assets.mjs writes sha/buildSha/buildId, and the
// install/deploy scripts write buildSha/buildId only. Accept both spellings.
const buildSha = typeof buildMeta.sha === "string" && buildMeta.sha
  ? buildMeta.sha
  : buildMeta.buildSha;
// The deploy helper verifies an out-of-tree copy without .git. In that case the build meta
// is the only SHA available, so the guard must not assume a repository is present.
let headSha = null;
try {
  headSha = execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
} catch {
  headSha = null;
}
if (headSha) {
  // Deploy producers write 8 hex chars and public-assets writes 12; both are prefixes.
  assert.ok(
    headSha.startsWith(buildSha),
    `stale build ${buildSha} for HEAD ${headSha.slice(0, 12)}; run bun run build before test:window-shell`,
  );
}

const results = [];
const pageErrors = [];
async function check(label, fn) {
  try {
    await fn();
    results.push({ label, ok: true });
    console.log(`PASS ${label}`);
  } catch (error) {
    results.push({ label, ok: false, reason: error?.message ?? String(error) });
    console.error(`FAIL ${label}: ${error?.message ?? error}`);
  }
}

const backend = createFixtureBackend();
let browser;
let preview;
let output = "";
try {
  backend.listen(0, "127.0.0.1");
  await once(backend, "listening");
  const previewPort = await freeLoopbackPort();
  preview = spawn(
    process.execPath,
    ["node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", String(previewPort), "--strictPort"],
    { cwd: process.cwd(), env: { ...process.env, MSO_SVELTE_API_ORIGIN: `http://127.0.0.1:${backend.address().port}` }, stdio: ["ignore", "pipe", "pipe"] },
  );
  preview.stdout.on("data", (chunk) => { output += chunk; });
  preview.stderr.on("data", (chunk) => { output += chunk; });
  const base = `http://127.0.0.1:${previewPort}`;
  let listening = false;
  for (const deadline = Date.now() + 30_000; Date.now() < deadline;) {
    if (preview.exitCode !== null) throw new Error(`preview exited: ${output}`);
    try { listening = (await fetch(base)).ok; } catch { /* starting */ }
    if (listening) break;
    await delay(100);
  }
  assert.ok(listening, output);
  browser = await launchChromium();

  async function openSeededPage({ expectWidgets = false, path = "/", desktop = "macos", dockPosition = "bottom", dockVisibility = "always" } = {}) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.on("pageerror", (error) => pageErrors.push(`${path}: ${error.message}`));
    await seed(page, { desktop, dockPosition, dockVisibility });
    await page.goto(`${base}${path}`);
    await page.locator(".workspace").waitFor({ state: "visible", timeout: 20_000 });
    await page.getByRole("navigation", { name: "Workspace apps" }).waitFor({ timeout: 20_000 });
    await page.locator(".desktop-icon-tile").first().waitFor({ state: "visible", timeout: 20_000 });
    if (expectWidgets) {
      await page.locator(".widget-card").nth(1).waitFor({ state: "visible", timeout: 20_000 });
    }
    return page;
  }

  await runFlatChecks({ check, openSeededPage });
  await runLauncherChecks({ check, openSeededPage });
  await runFocusChecks({ check, openSeededPage });
  await runInteractionChecks({ check, openSeededPage });
  await runDesktopActionChecks({ check, openSeededPage });
  await runMotionChecks({ check, openSeededPage });
  await runDragChecks({ check, openSeededPage });
  await runIconChecks({ check, openSeededPage });
  await runKeyboardChecks({ check, openSeededPage });
  await runChangeOsChecks({ check, browser, base });
  await runSurfaceChecks({ check, browser, base });
  await runOperationsChecks({ check, browser, base });
  await runMenuChecks({ check, browser, base });
  await runWindowOwnershipChecks({ check, browser, base });
  await runPanelLayoutChecks({ check, browser, base });
  await runSettingsModelsChecks({ check, browser, base });
  assert.deepEqual(pageErrors, [], `uncaught page errors: ${pageErrors.join(" | ")}`);
} finally {
  await browser?.close();
  if (preview && preview.exitCode === null) {
    preview.kill("SIGTERM");
    await once(preview, "exit");
  }
  backend.closeAllConnections();
  backend.close();
}

const failed = results.filter((result) => !result.ok);
console.log("\nWindow shell regression summary:");
for (const result of results) {
  console.log(`${result.ok ? "PASS" : "FAIL"} ${result.label}${result.ok ? "" : `\n     ${result.reason}`}`);
}
if (failed.length > 0) {
  console.error(`\n${failed.length} of ${results.length} window shell checks failed.`);
  process.exitCode = 1;
} else {
  console.log(`\nAll ${results.length} window shell checks passed.`);
}
