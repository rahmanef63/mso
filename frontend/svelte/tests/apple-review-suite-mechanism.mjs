// Desktop-only: the Files layout mechanism, run against 40 fixture entries.
//
// Every assertion targets the real scroll owner (.files-main on this build) and the
// containment invariant (.files-body must not exceed .win-body). No size-ratio claim about
// .files-body is made: a correct build measures well under the window, so a ratio rule
// would fail it.

import { waitWorkspaceReady } from "./_os-matrix-servers.mjs";
import { shoot } from "./apple-review-screenshots.mjs";
import { probeFilesMechanism } from "./apple-review-probes-panes.mjs";
import { scrollFilesToEnd } from "./apple-review-probes-phone.mjs";

export async function runMechanismChecks({ page, record, shoot, report, outDir, origin, tag, viewport }) {
          // ---- Files: structural mechanism checks (desktop only) ------------
          // Run with 40 entries so the list must overflow. On the integrated build the
          // scroller is .files-main and .files-body is intentionally overflow:hidden, so
          // assertions target .files-main. No size-ratio claim about .files-body is made:
          // measured 377 of 646 at 1440x900 (and 245 of 514 at 1024x768), so a
          // "body >= win-body - 40" rule would fail a correct build.
          if (!viewport.phone) {
            await page.goto(`${origin}/files/home/demo`, { waitUntil: "domcontentloaded" });
            await waitWorkspaceReady(page);
            await page.locator('[data-files-state="ready"]').first().waitFor({ state: "visible", timeout: 12_000 });
            await page.waitForFunction(
              () => document.querySelectorAll(".files-body [data-entry-open]").length >= 40,
              undefined,
              { timeout: 12_000 },
            ).catch(() => {});
            await page.waitForTimeout(400);
            const filesInitial = await page.evaluate(probeFilesMechanism);

            // 1. bounded: the file pane must not exceed the window body it lives in.
            const bounded = Boolean(filesInitial.filesBody && filesInitial.winBody)
              && filesInitial.filesBody.height <= filesInitial.winBody.height + 1;
            record(`files-body-bounded@${tag}`, bounded ? "pass" : "fail", {
              filesBodyHeight: filesInitial.filesBody?.height ?? null,
              winBodyHeight: filesInitial.winBody?.height ?? null,
              filesMainHeight: filesInitial.filesMain?.height ?? null,
              entryCount: filesInitial.entryCount,
            });

            // 2. filesMainScroller: .files-main owns the scroll when rows overflow.
            const mainScroller = Boolean(
              filesInitial.filesMain
              && (filesInitial.filesMain.overflowY === "auto" || filesInitial.filesMain.overflowY === "scroll")
              && filesInitial.filesMain.scrollHeight > filesInitial.filesMain.clientHeight + 1,
            );
            record(`files-main-scroller@${tag}`, mainScroller ? "pass" : "fail", {
              filesMain: filesInitial.filesMain,
              filesBodyOverflowY: filesInitial.filesBody?.overflowY ?? null,
            });

            // 3. winBodyNotScroller: the window body must not be the scroll owner.
            const winBodyNotScroller = Boolean(filesInitial.winBody)
              && filesInitial.winBody.scrollHeight <= filesInitial.winBody.clientHeight + 1;
            record(`files-winbody-not-scroller@${tag}`, winBodyNotScroller ? "pass" : "fail", {
              winBody: filesInitial.winBody,
            });

            // 4. after scrolling to the end: the Finder toolbar stays in the window and
            // the last row must be visible above the dock.
            await page.evaluate(scrollFilesToEnd);
            await page.waitForTimeout(300);
            const filesScrolled = await page.evaluate(probeFilesMechanism);
            const chromeStaysVisible = Boolean(filesScrolled.chrome && filesScrolled.frame)
              && filesScrolled.chrome.top >= filesScrolled.frame.top - 1
              && filesScrolled.chrome.bottom <= filesScrolled.frame.bottom + 1;
            record(`files-chrome-visible@${tag}`, chromeStaysVisible ? "pass" : "fail", {
              chrome: filesScrolled.chrome,
              frame: filesScrolled.frame,
              winBody: filesScrolled.winBody,
            });
            const lastRowReachable = Boolean(filesScrolled.lastRow && filesScrolled.frame)
              && filesScrolled.lastRow.top >= filesScrolled.frame.top - 1
              && filesScrolled.lastRow.bottom <= filesScrolled.frame.bottom + 1
              && (filesScrolled.dockTop === null || filesScrolled.lastRow.bottom <= filesScrolled.dockTop + 1);
            record(`files-last-row-visible@${tag}`, lastRowReachable ? "pass" : "fail", {
              lastRow: filesScrolled.lastRow,
              frame: filesScrolled.frame,
              dockTop: filesScrolled.dockTop,
              container: filesScrolled.filesMain ?? filesScrolled.filesBody,
            });

            record(`files-fixture-entries@${tag}`, filesScrolled.entryCount >= 40 ? "pass" : "fail", {
              entryCount: filesScrolled.entryCount,
              firstName: filesScrolled.renderedNames[0] ?? null,
              lastName: filesScrolled.renderedNames.at(-1) ?? null,
            });
            await shoot(page, report, outDir, `${tag}-files-scrolled-end`, "files scrolled to end", viewport);
          }
}
