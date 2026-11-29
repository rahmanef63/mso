// Phone-only: Home Screen tiles, the App Library, the bounded sheet and the Files header.
//
// The bounded sheet is exercised with tall content (40 Files entries, then Settings), not a
// two-item fixture, because a short list fits by accident and hides the document scroll.

import { waitWorkspaceReady } from "./_os-matrix-servers.mjs";
import { shoot } from "./apple-review-screenshots.mjs";
import { probeIphoneHome, probeAppLibrary, probeSheetBounded, probeIphoneFilesHeader } from "./apple-review-probes-phone.mjs";

export async function runPhoneChecks({ page, record, shoot, report, outDir, origin, tag, viewport }) {
          // ---- iPhone Home Screen: primary grid + App Library (phone only) -
          if (viewport.phone) {
            await page.goto(origin, { waitUntil: "domcontentloaded" });
            await waitWorkspaceReady(page);
            await page.waitForTimeout(500);
            const home = await page.evaluate(probeIphoneHome);
            const tileCountOk = home.hasGrid && home.tileCount >= 4 && home.tileCount <= 12;
            record(`iphone-home-tiles@${tag}`, tileCountOk ? "pass" : "fail", {
              hasGrid: home.hasGrid,
              tileCount: home.tileCount,
              tileLabels: home.tileLabels,
            });
            record(`iphone-home-overflow@${tag}`, home.doc.scrollWidth <= home.doc.innerWidth + 1 ? "pass" : "fail", home.doc);

            let libraryState = { open: false };
            if (home.libraryEntryPresent) {
              await page.locator(".ios-app-tile[aria-controls='ios-app-library'], .ios-library-tile-entry").first().click();
              await page.waitForTimeout(600);
              libraryState = await page.evaluate(probeAppLibrary);
              await shoot(page, report, outDir, `${tag}-app-library`, "App Library sheet", viewport);
              await page.keyboard.press("Escape").catch(() => {});
              await page.waitForTimeout(200);
            }
            const libraryOk = home.libraryEntryPresent
              && libraryState.open
              && libraryState.itemCount > 0;
            record(`iphone-app-library@${tag}`, libraryOk ? "pass" : "fail", {
              entryPresent: home.libraryEntryPresent,
              entryLabel: home.libraryAriaLabel,
              library: libraryState,
            });

            // The bounded sheet must hold with TALL content, not a 2-entry list. Open
            // Files (40 entries) and Settings, then assert the document does not scroll
            // and the app bar stays on screen after scrolling to the end.
            for (const tallPath of ["/files/home/demo", "/settings"]) {
              const tallTag = tallPath === "/settings" ? "settings" : "files";
              await page.goto(`${origin}${tallPath}`, { waitUntil: "domcontentloaded" });
              await waitWorkspaceReady(page);
              await page.waitForTimeout(700);
              const before = await page.evaluate(probeSheetBounded);
              await page.evaluate(() => {
                const doc = document.scrollingElement;
                if (doc) doc.scrollTop = doc.scrollHeight;
                const sheet = document.querySelector(".ios-sheet-windows");
                if (sheet) sheet.scrollTop = sheet.scrollHeight;
              });
              await page.waitForTimeout(400);
              const after = await page.evaluate(probeSheetBounded);
              const sheetOk = after.documentScrolls === false
                && after.barOnScreen === true
                && (after.sheetScroller?.isScroller === true || after.contentFits === true);
              record(`iphone-sheet-bounded-${tallTag}@${tag}`, sheetOk ? "pass" : "fail", {
                before,
                after,
              });
            }

            // iPhone Files header: exactly one search affordance, no dead tab bar.
            await page.goto(`${origin}/files/home/demo`, { waitUntil: "domcontentloaded" });
            await waitWorkspaceReady(page);
            await page.locator('[data-files-state="ready"]').first().waitFor({ state: "visible", timeout: 12_000 });
            await page.waitForTimeout(400);
            const header = await page.evaluate(probeIphoneFilesHeader);
            record(`iphone-files-header@${tag}`, header.searchCount === 1 && header.tabbarCount === 0
              ? "pass" : "fail", header);
          }
}
