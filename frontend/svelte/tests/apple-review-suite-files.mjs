// Files checks for one viewport x theme tag: list view, scroll clearance, chrome pinning,
// folder navigation, the applied theme and the loading state.

import assert from "node:assert/strict";
import { waitWorkspaceReady } from "./_os-matrix-servers.mjs";
import { shoot } from "./apple-review-screenshots.mjs";
import { probeOverflow, probeEntryScroller, scrollEntryListToEnd, probeDockClearance, probeSheetScrollOwner, probeChromePinned } from "./apple-review-probes-chrome.mjs";
import { probeThemeApplied, probeLoadingState } from "./apple-review-probes-utils.mjs";
import { TOP_BARS, BOTTOM_BARS } from "./apple-review-config.mjs";

export async function runFilesChecks({ page, record, shoot, report, outDir, origin, tag, viewport, theme, failedRequests }) {
          // ---- Files: list view -------------------------------------------
          const res = await page.goto(`${origin}/files/home/demo`, { waitUntil: "domcontentloaded" });
          assert.equal(res?.status(), 200, `${tag}: /files/home/demo expected 200, got ${res?.status()}`);
          await waitWorkspaceReady(page);
          await page.locator('[data-files-state="ready"]').first().waitFor({ state: "visible", timeout: 12_000 });
          await page.waitForFunction(
            () => document.querySelectorAll("[data-entry-open]").length > 1,
            undefined,
            { timeout: 12_000 },
          );
          await page.waitForTimeout(350);

          const overflow = await page.evaluate(probeOverflow);
          record(`overflow@${tag}`, overflow.scrollWidth <= overflow.innerWidth + 1 ? "pass" : "fail", {
            scrollWidth: overflow.scrollWidth,
            innerWidth: overflow.innerWidth,
            overflowing: overflow.overflowing,
          });

          const themeProbe = await page.evaluate(probeThemeApplied, theme);
          record(`theme@${tag}`, themeProbe.applied ? "pass" : "fail", themeProbe);

          const loading = await page.evaluate(probeLoadingState);
          record(`not-loading@${tag}`, !loading.stuck && !loading.hasOnlyLoadingText ? "pass" : "fail", loading);

          await shoot(page, report, outDir, `${tag}-files`, "files list", viewport);

          // ---- Files: scroll to the end of the list ------------------------
          const scroller = await page.evaluate(probeEntryScroller);
          assert.ok(scroller.found, `${tag}: no [data-entry-open] rows rendered`);
          await page.evaluate(scrollEntryListToEnd);
          await page.waitForTimeout(250);
          const clearance = await page.evaluate(probeDockClearance, { topBars: TOP_BARS, bottomBars: BOTTOM_BARS });
          // Requirement is concrete: the last row must end above the dock/tabbar top.
          // Whether the top bar is still pinned is asserted by chrome-pinned instead.
          const dockOk = clearance.found && clearance.clearsDock && clearance.insideViewport;
          record(`dock-clear@${tag}`, dockOk ? "pass" : "fail", {
            scroller,
            ...clearance,
          });
          const pinned = await page.evaluate(probeChromePinned, { topBars: TOP_BARS, bottomBars: BOTTOM_BARS });
          record(`chrome-pinned@${tag}`, pinned.pinned ? "pass" : "fail", pinned);
          // Phone viewports render a full-screen sheet; the document must not be the scroll owner.
          if (viewport.phone) {
            const scrollOwner = await page.evaluate(probeSheetScrollOwner);
            record(`sheet-scroll@${tag}`, scrollOwner.documentScrolls === false ? "pass" : "fail", scrollOwner);
          }
          await shoot(page, report, outDir, `${tag}-files-scrolled`, "files list scrolled to end", viewport);

          // ---- Files: navigate into a folder -------------------------------
          await page.evaluate(() => { const s = document.scrollingElement; if (s) s.scrollTop = 0; });
          const folder = page.locator('[data-entry-open="projects"]').first();
          const folderExists = await folder.count() > 0;
          if (folderExists) {
            const tapOpens = await page.locator('.workspace[data-chrome="ios"], .workspace[data-chrome="android"]').count() > 0;
            await (tapOpens ? folder.click() : folder.dblclick());
            const nested = page.locator('[data-entry-open="app.ts"]').first();
            const reached = await nested.waitFor({ state: "visible", timeout: 10_000 }).then(() => true).catch(() => false);
            record(`files-navigate@${tag}`, reached ? "pass" : "fail", {
              clicked: "projects",
              expectedEntry: "app.ts",
              reached,
              path: await page.evaluate(() => window.location.pathname),
              failedRequests: failedRequests.list.slice(-6),
            });
            await shoot(page, report, outDir, `${tag}-files-nested`, "files nested folder", viewport);
          } else {
            record(`files-navigate@${tag}`, "fail", { reason: "projects row not rendered" });
          }
}
