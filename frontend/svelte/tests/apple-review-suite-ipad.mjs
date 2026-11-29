// iPad split suite: one panel below the 36rem threshold, and each pane its own scroller.
//
// An open app window hides .ios-home-stage, which makes every iPad metric read 0x0 and
// pass, so entering the split state reloads until no window remains. Every measurement is
// pane-relative; document-level state passes while both panels are stacked and unusable.

import { waitWorkspaceReady } from "./_os-matrix-servers.mjs";
import { attachErrorCollectors } from "./_os-matrix-servers.mjs";
import { stubServiceWorker } from "./apple-review-fixtures.mjs";
import { shoot } from "./apple-review-screenshots.mjs";
import { probeIpadSplit, scrollIpadPanesToEnd, enterIpadSplit } from "./apple-review-probes-ipad.mjs";
import { IPAD_VIEWPORTS, THEMES } from "./apple-review-config.mjs";

export async function runIpadSuite({ browser, record, report, outDir, origin, fixtureState }) {
    // ---- iPad split pane (chrome=ios + device=ipad) ----------------------
    // Highest-value Apple surface: two panels inside narrow panes. Measured per pane,
    // because document-level state passes while both panels are stacked and unusable.
    for (const ipad of IPAD_VIEWPORTS) {
      for (const theme of THEMES) {
        const tag = `ipad-${ipad.name}-${theme}`;
        fixtureState.role = "viewer";
        fixtureState.prefs = {
          tweaks: { theme },
          quicklinks: [],
          updates: { auto: true, channel: "stable" },
          updatedAt: Date.now(),
        };
        const ctx = await browser.newContext({
          viewport: { width: ipad.width, height: ipad.height },
          colorScheme: theme,
          deviceScaleFactor: 1,
        });
        await stubServiceWorker(ctx);
        const page = await ctx.newPage();
        const errors = attachErrorCollectors(page);
        try {
          const entered = await enterIpadSplit(page, origin, async (p) => {
            for (let attempt = 0; attempt < 4; attempt += 1) {
              const open = await p.evaluate(() => document.querySelectorAll(".win-frame").length);
              if (open === 0) return { cleared: true, attempts: attempt };
              await p.reload({ waitUntil: "domcontentloaded" });
              await waitWorkspaceReady(p);
            }
            return { cleared: false, attempts: 4 };
          }, waitWorkspaceReady);

          if (!entered.entered) {
            record(`ipad-split@${tag}`, "fail", {
              reason: entered.reason,
              cleared: entered.cleared,
              deviceForm: entered.state?.deviceForm ?? null,
              split: entered.state?.split ?? null,
            });
            continue;
          }

          const initial = entered.state;
          record(`ipad-split@${tag}`, "pass", {
            deviceForm: initial.deviceForm,
            chrome: initial.chrome,
            split: initial.split,
            cleared: entered.cleared,
          });

          // (a) One panel at a time below the 36rem container threshold.
          record(`ipad-single-panel@${tag}`, initial.underSinglePanelThreshold
            ? (initial.bothPanelsRendered ? "fail" : "pass")
            : "pass", {
            containerWidth: initial.containerWidth,
            underSinglePanelThreshold: initial.underSinglePanelThreshold,
            sidebarRendered: Boolean(initial.sidebar) && initial.sidebarDisplay !== "none",
            detailRendered: Boolean(initial.detail),
            sidebarDisplay: initial.sidebarDisplay,
            sidebar: initial.sidebar,
            detail: initial.detail,
            bothPanelsRendered: initial.bothPanelsRendered,
          });

          // (b) Sidebar owns its scroll and its last row is reachable. When the design
          // collapses to one panel the sidebar is display:none, so there is no sidebar
          // to scroll and this must pass without one.
          const sidebarHidden = !initial.sidebar
            || initial.sidebarDisplay === "none"
            || (initial.sidebar?.height ?? 0) === 0;
          const sidebarOk = sidebarHidden
            ? true
            : Boolean(initial.sidebarScroller?.isScroller && initial.aboutInsidePane);
          record(`ipad-sidebar-scroll@${tag}`, sidebarOk ? "pass" : "fail", {
            sidebarHidden,
            sidebarDisplay: initial.sidebarDisplay,
            navListRendered: initial.navListRendered,
            sidebarScroller: initial.sidebarScroller,
            sidebarAsideScroller: initial.sidebarAsideScroller,
            paneScrollerClass: initial.paneScrollerClass,
            about: initial.about,
            aboutInsidePane: initial.aboutInsidePane,
          });

          // (c) Detail owns its scroll; last control reachable inside the pane.
          record(`ipad-detail-scroll@${tag}`, initial.detailScroller?.isScroller ? "pass" : "fail", {
            detailScroller: initial.detailScroller,
            reduceMotion: initial.reduceMotion,
            reduceMotionInsidePane: initial.reduceMotionInsidePane,
          });

          // (d) Files pane renders the fixture entries and its list is the scroller.
          // The integrated build scrolls .files-main; the pane is ~505px wide, so the
          // "fill over half the pane" heuristic does not apply. Assert structure.
          const ipadFilesOk = initial.entryCount === 40
            && initial.filesPaneScroller?.isScroller === true;
          record(`ipad-files@${tag}`, ipadFilesOk ? "pass" : "fail", {
            entryCounts: initial.entryCounts,
            entryCount: initial.entryCount,
            firstName: initial.renderedNames[0] ?? null,
            lastName: initial.renderedNames.at(-1) ?? null,
            filesBody: initial.filesBody,
            filesMain: initial.filesMain,
            filesPane: initial.filesPane,
            filesPaneScroller: initial.filesPaneScroller,
            filesBodyFills: initial.filesBodyFills,
            filesBodyRatio: initial.filesBodyRatio,
          });

          // (e) No horizontal overflow, document does not scroll.
          record(`ipad-overflow@${tag}`, initial.doc.scrollWidth <= initial.doc.innerWidth + 1 ? "pass" : "fail", {
            scrollWidth: initial.doc.scrollWidth,
            innerWidth: initial.doc.innerWidth,
          });
          record(`ipad-no-doc-scroll@${tag}`, initial.doc.scrollHeight <= initial.doc.clientHeight + 4 ? "pass" : "fail", {
            scrollHeight: initial.doc.scrollHeight,
            clientHeight: initial.doc.clientHeight,
          });

          await shoot(page, report, outDir, `${tag}-initial`, "iPad split initial", ipad);
          await page.evaluate(scrollIpadPanesToEnd);
          await page.waitForTimeout(300);
          const scrolled = await page.evaluate(probeIpadSplit);
          // When the sidebar is collapsed to one panel there is no About row to reach;
          // the detail pane's last control is the reachable one.
          const sidebarCollapsed = !scrolled.sidebar
            || scrolled.sidebarDisplay === "none"
            || (scrolled.sidebar?.height ?? 0) === 0;
          const scrollEndOk = scrolled.reduceMotionInsidePane
            && (sidebarCollapsed || scrolled.aboutInsidePane);
          record(`ipad-scroll-to-end@${tag}`, scrollEndOk ? "pass" : "fail", {
            sidebarCollapsed,
            about: scrolled.about,
            aboutInsidePane: scrolled.aboutInsidePane,
            reduceMotion: scrolled.reduceMotion,
            reduceMotionInsidePane: scrolled.reduceMotionInsidePane,
            sidebarScroller: scrolled.sidebarScroller,
            detailScroller: scrolled.detailScroller,
            paneScrollerClass: scrolled.paneScrollerClass,
          });
          await shoot(page, report, outDir, `${tag}-scrolled`, "iPad split scrolled", ipad);

          if (errors.length > 0) {
            report.pageErrors.push({ tag, errors });
            record(`ipad-page-errors@${tag}`, "fail", { errors });
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          record(`ipad-harness@${tag}`, "fail", { error: message });
        } finally {
          await ctx.close();
        }
      }
    }
}
