// Desktop-only: the Settings sidebar and detail pane must each own their scroll.
//
// Measured before scrolling, because the pane height is the defect; scrolling first moves
// the panes out of the frame on every build and hides it. About is the last sidebar row and
// must be reachable above the dock.

import { shoot } from "./apple-review-screenshots.mjs";
import { probePaneScrollers, scrollPanesToEnd } from "./apple-review-probes-panes.mjs";
import { probeDockNonOverlap } from "./apple-review-probes-phone.mjs";

export async function runPaneChecks({ page, record, shoot, report, outDir, tag, viewport }) {
          // ---- Settings panes own their scroll (desktop only) --------------
          // Asserted on the sidebar, not on Appearance alone: the sidebar lists every
          // section and is the pane that strands About in the baseline build.
          if (!viewport.phone) {
            // Measure the panes before any scroll: their height is the defect, and
            // scrolling the page first moves them out of the frame for every build.
            const panesBefore = await page.evaluate(probePaneScrollers);
            const sidebarBounded = panesBefore.sidebar.present
              && panesBefore.sidebar.bottom <= panesBefore.frameBottom + 1;
            const detailBounded = panesBefore.detail.present
              && panesBefore.detail.bottom <= panesBefore.frameBottom + 1;
            await page.evaluate(scrollPanesToEnd);
            await page.waitForTimeout(250);
            const panesAfter = await page.evaluate(probePaneScrollers);
            // Assert on the real scroll list (.sidebar-nav) when present, else the aside.
            const nav = panesAfter.navList?.present ? panesAfter.navList : panesAfter.sidebar;
            const detail = panesAfter.detail;
            const scrollsItself = (pane) => pane.present
              && (pane.overflowAmount <= 0
                || ((pane.overflowY === "auto" || pane.overflowY === "scroll") && pane.scrollTop > 0));
            const sidebarOk = sidebarBounded && scrollsItself(nav);
            const detailOk = detailBounded && scrollsItself(detail);
            record(`settings-panes-scroll@${tag}`, sidebarOk && detailOk ? "pass" : "fail", {
              before: panesBefore,
              after: panesAfter,
              sidebarBounded,
              detailBounded,
              scrollerUsed: panesAfter.navList?.present ? ".sidebar-nav" : ".settings-sidebar",
              sidebarScrolls: sidebarOk,
              detailScrolls: detailOk,
              aboutReachable: panesAfter.aboutItem.reachable,
            });
            // About is the last sidebar row: it must be reachable inside the window frame
            // and above the dock, otherwise the section list is unusable.
            record(`settings-about-reachable@${tag}`, panesAfter.aboutItem.reachable ? "pass" : "fail", {
              aboutItem: panesAfter.aboutItem,
              frameBottom: panesAfter.frameBottom,
              dockTop: panesAfter.dockTop,
            });
            const dockProbe = await page.evaluate(probeDockNonOverlap);
            record(`dock-non-overlap@${tag}`, dockProbe.found && !dockProbe.overlaps ? "pass" : "fail", dockProbe);
            await shoot(page, report, outDir, `${tag}-settings-scrolled`, "settings scrolled to end", viewport);
          }
}
