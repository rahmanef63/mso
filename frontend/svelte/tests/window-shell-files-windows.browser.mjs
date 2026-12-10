// Windows Files shell containment: the Explorer variant fills the window body and owns
// its own scroll.
//
// Regression: adb67203 made Files edge-to-edge in every shell. macOS Finder already
// bounded its layout to the window body, but the Windows Explorer variant let
// .files-shell grow with the directory: an empty folder left a blank strip below the
// status bar, and 40 entries pushed the command bar and status bar out of the window
// while .win-body owned the only scrollbar.
//
// The fixture and measurement helpers live in window-shell-files-windows-fixtures.mjs;
// the assertions live in window-shell-files-windows-checks.mjs so every file stays under
// the architecture line ratchet.

import assert from "node:assert/strict";
import {
  ENTRY_COUNT,
  VIEWPORT,
  createChecker,
  delay,
  measure,
  seed,
  setEntryCount,
  startFixture,
} from "./window-shell-files-windows-fixtures.mjs";
import { runEmptyChecks, runFullChecks } from "./window-shell-files-windows-checks.mjs";

const fixture = await startFixture();
const { check, finish } = createChecker();
try {
  const page = await fixture.browser.newPage({ viewport: VIEWPORT });
  await seed(page);
  await page.goto(fixture.base);
  await page.locator(".workspace").waitFor({ state: "visible", timeout: 20_000 });
  await page.getByRole("navigation", { name: "Workspace apps" }).waitFor({ timeout: 20_000 });
  await page.locator('.desktop-icon-tile[data-app="files"]').dblclick();
  await page.locator(".files-shell.is-explorer").waitFor({ state: "visible", timeout: 20_000 });
  await page.locator("[data-files-state='ready']").waitFor({ state: "visible", timeout: 20_000 });
  await delay(400);

  // 1. Empty directory: the shell fills the edge-to-edge window body and the status
  //    bar sits at its bottom, with no blank strip underneath.
  await runEmptyChecks({ page, measure, check });

  // 2. Forty entries: the entry list scrolls inside .files-main while the command bar
  //    and the status bar stay pinned inside the window.
  setEntryCount(ENTRY_COUNT);
  await runFullChecks({ page, measure, check });
} catch (error) {
  assert.fail(`suite setup failed: ${error?.message ?? error}`);
} finally {
  await fixture.stop();
  finish();
}
