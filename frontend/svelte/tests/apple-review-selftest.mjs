import assert from "node:assert/strict";
import {
  probeOverflow, scrollEntryListToEnd, probeDockClearance, probeSheetScrollOwner,
} from "./apple-review-probes-chrome.mjs";
import { probeFilesMechanism, probePaneScrollers } from "./apple-review-probes-panes.mjs";
import { scrollFilesToEnd } from "./apple-review-probes-phone.mjs";
import { probePrincipalTargets, probeLoadingState, probeFocus, probeThemeApplied } from "./apple-review-probes-utils.mjs";
import { selfTestRest } from "./apple-review-selftest-rest.mjs";

// Deterministic probe verification against a synthetic DOM: every probe must both detect
// the bad case and accept the good case, so a green run cannot be vacuous. Without this a
// probe that always passes is indistinguishable from a green product.

export async function selfTest(browser) {
  const page = await browser.newPage();
  const results = [];
  const check = (name, actual, expected, detail) => {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    results.push({ name, ok, actual, expected, ...(detail ? { detail } : {}) });
  };
  try {
    await page.setContent(`<!doctype html><html><head><style>
      body { margin: 0; }
      #wide { width: 2000px; height: 10px; }
      #bar { position: fixed; top: 0; left: 0; right: 0; height: 40px; background: #333; }
      #dock { position: fixed; bottom: 0; left: 0; right: 0; height: 60px; background: #333; }
      #rows { position: absolute; top: 0; width: 200px; height: 700px; overflow-y: auto; }
      #rows button { display: block; width: 100%; height: 44px; }
      #small { width: 20px; height: 20px; background: #666; }
      #focusable:focus-visible { outline: 2px solid red; }
    </style></head><body>
      <div id="wide" class="wide"></div>
      <div id="bar" class="bar"></div>
      <div id="rows" data-rows></div>
      <div id="dock" class="dock"></div>
      <div id="small" class="principal">tiny</div>
      <button id="focusable" class="focusable">focus me</button>
    </body></html>`);
    await page.evaluate(() => {
      const rows = document.querySelector("#rows");
      for (let i = 0; i < 30; i += 1) {
        const button = document.createElement("button");
        button.setAttribute("data-entry-open", `row-${i}`);
        button.textContent = `row ${i}`;
        rows.appendChild(button);
      }
    });

    const overflow = await page.evaluate(probeOverflow);
    check("overflow detects a too-wide element", overflow.scrollWidth > overflow.innerWidth + 1, true);
    check("overflow names the offender", overflow.overflowing.includes("div.wide"), true);

    await page.evaluate(() => { document.querySelector("#wide").style.width = "100px"; });
    const noOverflow = await page.evaluate(probeOverflow);
    check("overflow clears once the element fits", noOverflow.scrollWidth <= noOverflow.innerWidth + 1, true);

    await page.evaluate(scrollEntryListToEnd);
    const clearance = await page.evaluate(probeDockClearance, {
      topBars: [".bar"], bottomBars: [".dock"],
    });
    check("clearance measures header and dock", [clearance.headerBottom, clearance.dockTop], [40, 660]);
    check("clearance bites when the last row sits under the dock", clearance.clearsDock, false);
    check("a fixed bar counts as pinned", clearance.barsOnScreen, true);

    const targets = await page.evaluate(probePrincipalTargets, [".principal"]);
    check("targets counts a 20px control", targets.undersized.length, 1);

    const loading = await page.evaluate(probeLoadingState);
    check("loading is clean on static content", loading.stuck || loading.hasOnlyLoadingText, false);

    await page.evaluate(() => {
      const busy = document.createElement("div");
      busy.setAttribute("aria-busy", "true");
      busy.className = "busy-region";
      busy.textContent = "working";
      document.body.appendChild(busy);
    });
    const busyState = await page.evaluate(probeLoadingState);
    check("loading detects a visible aria-busy region", busyState.stuck, true);

    const beforeTall = await page.evaluate(probeSheetScrollOwner);
    check("sheet-scroll sees no document scroll yet", beforeTall.documentScrolls, false);
    await page.evaluate(() => {
      const spacer = document.createElement("div");
      spacer.id = "tall";
      spacer.style.cssText = "height:3000px;width:10px";
      document.body.appendChild(spacer);
      const el = document.createElement("div");
      el.className = "ios-sheet-windows";
      el.style.cssText = "height:80px;overflow-y:auto";
      el.innerHTML = "<div style='height:400px'>tall</div>";
      document.body.appendChild(el);
    });
    const scrollOwner = await page.evaluate(probeSheetScrollOwner);
    check("sheet-scroll sees the document scroll", scrollOwner.documentScrolls, true);
    check("sheet-scroll sees a bounded inner scroller", scrollOwner.boundedScrollers.some((s) => s.selector === "ios-sheet-windows"), true);

    await page.evaluate(() => document.querySelector("#focusable").focus());
    await page.keyboard.press("Shift");
    const focus = await page.evaluate(probeFocus);
    check("focus probe reports a reached element", focus.reached, true);
    check("focus probe reports the painted indicator", focus.paintsIndicator, true);

    const theme = await page.evaluate(probeThemeApplied, "dark");
    check("theme probe bites when the theme attribute is absent", theme.applied, false);

    // Panes: a pane taller than the frame must report as unbounded, a bounded pane as ok.
    await page.setContent(`<!doctype html><html><head><style>
      body { margin: 0; }
      .win-frame { position: absolute; top: 60px; height: 400px; width: 600px; overflow: hidden; }
      .settings-sidebar { height: 900px; width: 200px; }
      .split-detail { height: 200px; width: 300px; overflow-y: auto; }
      .split-detail > div { height: 600px; }
      .app-dock { position: fixed; bottom: 0; height: 60px; width: 300px; }
    </style></head><body>
      <div class="win-frame"><aside class="settings-sidebar">
        <nav>
          ${Array.from({ length: 20 }, (_, i) => `<button data-settings-section="s${i}" style="display:block;height:44px;width:100%">Section ${i}</button>`).join("")}
          <button data-settings-section="about" style="display:block;height:44px;width:100%">About</button>
        </nav>
      </aside><div class="split-detail"><div>detail</div></div></div>
      <div class="app-dock"></div>
    </body></html>`);
    const unbounded = await page.evaluate(probePaneScrollers);
    check("pane probe reports a 900px sidebar unbounded", unbounded.sidebar.present && unbounded.sidebar.bottom > unbounded.frameBottom, true);
    check("pane probe reports About unreachable when the pane overflows", unbounded.aboutItem.reachable, false);
    await page.evaluate(() => {
      const sidebar = document.querySelector(".settings-sidebar");
      sidebar.style.height = "300px";
      sidebar.style.overflowY = "auto";
    });
    const bounded = await page.evaluate(probePaneScrollers);
    check("pane probe accepts a bounded sidebar", bounded.sidebar.bottom <= bounded.frameBottom + 1, true);
    check("pane probe sees the bounded detail scroller", bounded.detail.overflowAmount > 0 && bounded.detail.overflowY === "auto", true);

    // Files mechanism: unbounded body must be detected as such, and a bounded one accepted.
    await page.setContent(`<!doctype html><html><head><style>
      body { margin: 0; }
      .win-frame { position: absolute; top: 0; height: 400px; width: 600px; overflow: hidden; }
      .win-body { height: 300px; overflow-y: auto; }
      .files-body { overflow: hidden; }
      .files-shell .finder-toolbar { height: 40px; }
      .entry-list { overflow: hidden; }
    </style></head><body>
      <article class="win-frame"><div class="win-body"><section class="files-shell">
        <header class="finder-toolbar"><nav class="finder-crumbs">home / demo</nav></header>
        <div class="files-body"><ul class="entry-list">
          ${Array.from({ length: 40 }, (_, i) => `<li><button data-entry-open="e${i}">e${i}</button></li>`).join("")}
        </ul></div>
      </section></div></article>
    </body></html>`);
    const unboundedFiles = await page.evaluate(probeFilesMechanism);
    check("files mechanism flags an unbounded body", unboundedFiles.filesBody.height > unboundedFiles.winBody.height + 1, true);
    check("files mechanism finds no inner scroller", Boolean(unboundedFiles.filesBody.scrolls || unboundedFiles.list.scrolls), false);
    check("files mechanism flags the window body as the scroll owner", unboundedFiles.winBody.scrollHeight > unboundedFiles.winBody.clientHeight + 1, true);

    await page.evaluate(() => {
      const body = document.querySelector(".files-body");
      body.style.height = "200px";
      const list = document.querySelector(".entry-list");
      list.style.cssText = "height:200px;overflow-y:auto";
      document.querySelector(".win-body").scrollTop = 0;
    });
    const boundedFiles = await page.evaluate(probeFilesMechanism);
    check("files mechanism accepts a bounded body", boundedFiles.filesBody.height <= boundedFiles.winBody.height + 1, true);
    check("files mechanism accepts an inner scroller", boundedFiles.list.scrolls, true);
    check("files mechanism accepts a non-scrolling window body", boundedFiles.winBody.scrollHeight <= boundedFiles.winBody.clientHeight + 1, true);
    await page.evaluate(scrollFilesToEnd);
    const scrolledFiles = await page.evaluate(probeFilesMechanism);
    check(
      "files mechanism keeps the chrome in the window after scrolling",
      scrolledFiles.chrome.top >= scrolledFiles.frame.top - 1 && scrolledFiles.chrome.bottom <= scrolledFiles.frame.bottom + 1,
      true,
    )
    await selfTestRest({ page, check });

  } finally {
    await page.close();
  }
  return results;
}
