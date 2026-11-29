// Self-test part two: prefs error pane, dock geometry, iPhone home and library, bounded
// sheet, Files header, and the iPad split probe.
//
// Split from the first half only because the file-length ratchet is real. Every assertion
// here proves the same thing: a probe both bites on a bad DOM and clears on a good one.

import { probePrefsError, probeDockNonOverlap, probeIphoneHome, probeAppLibrary, probeSheetBounded, probeIphoneFilesHeader } from "./apple-review-probes-phone.mjs";
import { probeIpadSplit } from "./apple-review-probes-ipad.mjs";

export async function selfTestRest({ page, check }) {
    // Preferences error surface: readable error text inside the window.
    await page.setContent(`<!doctype html><html><head><style>
      body { margin: 0; }
      .win-frame { position: absolute; top: 40px; height: 500px; width: 600px; overflow: hidden; }
      .settings-root { height: 120px; }
    </style></head><body>
      <article class="win-frame"><section class="settings-root" data-settings-state="error">
        <p role="alert">The MSO preferences response is invalid.</p>
        <button type="button">Retry</button>
      </section></article>
    </body></html>`);
    const prefsError = await page.evaluate(probePrefsError);
    check("prefs error probe reads the error state", prefsError.state, "error");
    check("prefs error probe finds readable error text", prefsError.hasErrorText, true);
    check("prefs error probe confirms the pane is inside the window", prefsError.insideWindow, true);
    check("prefs error probe confirms the alert is inside the window", prefsError.alertInsideWindow, true);

    await page.setContent(`<!doctype html><html><head><style>
      body { margin: 0; }
      .win-frame { position: absolute; top: 0; height: 400px; width: 600px; overflow: hidden; }
      .settings-root { height: 60px; }
    </style></head><body>
      <article class="win-frame"><section class="settings-root" data-settings-state="ready">All good</section></article>
      <div class="app-dock"></div>
    </body></html>`);
    const prefsOk = await page.evaluate(probePrefsError);
    check("prefs error probe stays quiet on a healthy pane", prefsOk.hasErrorText, false);

    // Dock geometry needs its own fixture: .app-dock must sit below a measured frame.
    await page.setContent(`<!doctype html><html><head><style>
      body { margin: 0; }
      .win-frame { position: absolute; top: 0; height: 300px; width: 600px; overflow: hidden; }
      .app-dock { position: fixed; bottom: 0; height: 60px; width: 300px; }
    </style></head><body>
      <article class="win-frame"></article>
      <div class="app-dock"></div>
    </body></html>`);
    const dockOk = await page.evaluate(probeDockNonOverlap);
    check("dock probe measures a dock below the frame", dockOk.found && dockOk.dockTop >= dockOk.frameBottom, true);
    await page.evaluate(() => {
      const dock = document.querySelector(".app-dock");
      dock.style.bottom = "auto";
      dock.style.top = "0px";
    });
    const dockBad = await page.evaluate(probeDockNonOverlap);
    check("dock probe bites when the dock covers the frame", dockBad.overlaps, true);

    // iPhone home: tile count must be a sane subset and the library must list the rest.
    await page.setContent(`<!doctype html><html><head><style>
      body { margin: 0; }
      .ios-app-grid { display: grid; grid-template-columns: repeat(4, 1fr); }
      .ios-app-tile { height: 80px; }
    </style></head><body>
      <div class="ios-app-grid">
        ${Array.from({ length: 8 }, (_, i) => `<button class="ios-app-tile" aria-label="App ${i}">App ${i}</button>`).join("")}
        <button class="ios-app-tile ios-library-tile-entry" aria-controls="ios-app-library" aria-label="App Library, 12 more apps">App Library</button>
      </div>
      <div id="ios-app-library" role="dialog" aria-modal="true">
        <h2 id="ios-library-title">App Library</h2>
        ${Array.from({ length: 12 }, (_, i) => `<button class="ios-library-tile" aria-label="Extra ${i}">Extra ${i}</button>`).join("")}
      </div>
    </body></html>`);
    const homeGood = await page.evaluate(probeIphoneHome);
    check("iphone home probe counts tiles including the library entry", homeGood.tileCount, 9);
    check("iphone home probe finds the library entry", homeGood.libraryEntryPresent, true);
    const libraryGood = await page.evaluate(probeAppLibrary);
    check("app library probe lists the remaining apps", libraryGood.open && libraryGood.itemCount > 0, true);

    await page.evaluate(() => {
      document.querySelectorAll(".ios-app-tile:not(.ios-library-tile-entry)").forEach((el) => el.remove());
    });
    const homeEmpty = await page.evaluate(probeIphoneHome);
    check("iphone home probe bites when the grid is emptied", homeEmpty.tileCount <= 1, true);

    // Bounded phone sheet: document must not scroll when the sheet owns a tall list.
    await page.setContent(`<!doctype html><html><head><style>
      html, body { height: 100%; overflow: hidden; margin: 0; }
      .mobile-app-bar { position: sticky; top: 0; height: 50px; }
      .ios-sheet-windows { height: 600px; overflow-y: auto; }
    </style></head><body>
      <header class="mobile-app-bar">Back</header>
      <div class="ios-sheet-windows">${"<div style='height:60px'>row</div>".repeat(40)}</div>
    </body></html>`);
    const sheetGood = await page.evaluate(probeSheetBounded);
    check("sheet probe accepts a bounded sheet", sheetGood.documentScrolls, false);
    // Guard the exact field name the suite consumes, so a rename cannot pass unnoticed.
    check("sheet probe exposes documentScrolls for the suite", Object.hasOwn(sheetGood, "documentScrolls"), true);
    check("sheet probe sees the inner scroller", sheetGood.sheetScroller.isScroller, true);
    check("sheet probe confirms the bar is on screen", sheetGood.barOnScreen, true);
    await page.evaluate(() => {
      document.documentElement.style.overflow = "visible";
      document.body.style.overflow = "visible";
      document.body.appendChild(Object.assign(document.createElement("div"), { style: "height:900px" }));
    });
    const sheetBad = await page.evaluate(probeSheetBounded);
    check("sheet probe bites when the document scrolls", sheetBad.documentScrolls, true);

    // iPhone Files header: one search, no tab bar.
    await page.setContent(`<!doctype html><html><body>
      <section class="files-shell">
        <input type="search" placeholder="Search">
        <button aria-label="Actions">Actions</button>
      </section>
    </body></html>`);
    const headerGood = await page.evaluate(probeIphoneFilesHeader);
    check("iphone header probe counts one search", headerGood.searchCount, 1);
    check("iphone header probe counts no tab bar", headerGood.tabbarCount, 0);
    await page.evaluate(() => {
      document.querySelector(".files-shell").insertAdjacentHTML("beforeend", '<input type="search" placeholder="Find"><div class="ios-tabbar"></div>');
    });
    const headerBad = await page.evaluate(probeIphoneFilesHeader);
    check("iphone header probe bites on a duplicate search", headerBad.searchCount, 2);
    check("iphone header probe bites on a dead tab bar", headerBad.tabbarCount, 1);

    // iPad split: panes are the layout unit, so the probe must read pane-relative state.
    await page.setContent(`<!doctype html><html><head><style>
      body { margin: 0; }
      .ios-pad-split { display: grid; grid-template-columns: 300px 400px; gap: 12px; height: 400px; }
      .ios-pad-pane { min-height: 0; overflow: auto; }
      .ios-pad-pane.is-settings .settings-sidebar { height: 1200px; }
      .ios-pad-pane.is-settings .split-detail { height: 900px; }
      .ios-pad-pane.is-files .files-body { height: 60px; overflow: hidden; }
      .app-dock { position: fixed; bottom: 0; height: 50px; width: 200px; }
    </style></head><body>
      <div class="ios-pad-split">
        <section class="ios-pad-pane is-settings">
          <aside class="settings-sidebar"><nav class="sidebar-nav">
            <button data-settings-section="appearance">Appearance</button>
            <button data-settings-section="about">About</button>
          </nav></aside>
          <div class="split-detail"><p>Reduce motion</p></div>
        </section>
        <section class="ios-pad-pane is-files">
          <div class="files-body"><ul class="entry-list">
            <li><button data-entry-open="projects">projects</button></li>
            <li><button data-entry-open="notes.txt">notes.txt</button></li>
          </ul></div>
        </section>
      </div>
      <div class="app-dock"></div>
    </body></html>`);
    await page.evaluate(() => {
      const el = document.createElement("div");
      el.setAttribute("data-device-form", "ipad");
      document.body.appendChild(el);
      const ws = document.createElement("div");
      ws.className = "workspace";
      ws.setAttribute("data-chrome", "ios");
      document.body.appendChild(ws);
    });
    const ipadBroken = await page.evaluate(probeIpadSplit);
    check("ipad probe reads the device form", ipadBroken.deviceForm, "ipad");
    check("ipad probe flags both panels rendered", ipadBroken.bothPanelsRendered, true);
    check("ipad probe reports the sidebar as not a scroller", ipadBroken.sidebarScroller.isScroller, false);
    check("ipad probe sees both fixture entries in the files pane", ipadBroken.bothFixtureEntriesRendered, true);
    check("ipad probe flags a 60px files body as not filling its pane", ipadBroken.filesBodyFills, false);

    await page.evaluate(() => {
      const sidebar = document.querySelector(".settings-sidebar");
      sidebar.style.height = "300px";
      // Mirrors the integrated build: the aside is chrome, .sidebar-nav scrolls.
      const nav = sidebar.querySelector("nav");
      nav.className = "sidebar-nav";
      nav.style.overflowY = "auto";
      nav.style.height = "260px";
      nav.innerHTML =
        Array.from({ length: 20 }, (_, i) => `<button data-settings-section="s${i}" style="display:block;height:44px;width:100%">Section ${i}</button>`).join("")
        + '<button data-settings-section="about" style="display:block;height:44px;width:100%">About</button>';
      const detail = document.querySelector(".split-detail");
      detail.style.height = "200px";
      detail.style.overflowY = "auto";
      detail.innerHTML = Array.from({ length: 30 }, () => "<p>row</p>").join("")
        + '<p id="rm">Reduce motion</p>';
      const body = document.querySelector(".ios-pad-pane.is-files .files-body");
      body.style.height = "380px";
      const list = body.querySelector(".entry-list");
      list.style.cssText = "height:300px;overflow-y:auto";
      list.innerHTML = Array.from({ length: 40 }, (_, i) => `<li><button data-entry-open="${i === 0 ? "projects" : i === 1 ? "notes.txt" : `r${i}`}">r${i}</button></li>`).join("");
      document.querySelector(".ios-pad-pane.is-files").style.height = "400px";
    });
    const ipadFixed = await page.evaluate(probeIpadSplit);
    check("ipad probe accepts a bounded sidebar scroller", ipadFixed.sidebarScroller.isScroller, true);
    check("ipad probe accepts a bounded detail scroller", ipadFixed.detailScroller.isScroller, true);
    check("ipad probe accepts a files body filling its pane", ipadFixed.filesBodyFills, true);
    const ipadScrolled = await page.evaluate(() => {
      // Scroll each pane independently, mirroring scrollIpadPanesToEnd.
      for (const el of [
        ".ios-pad-pane.is-settings .sidebar-nav",
        ".ios-pad-pane.is-settings .settings-sidebar",
        ".ios-pad-pane.is-settings .split-detail",
        ".ios-pad-pane.is-settings",
        ".ios-pad-pane.is-files .files-main",
        ".ios-pad-pane.is-files .entry-list",
        ".ios-pad-pane.is-files",
      ].map((sel) => document.querySelector(sel))) {
        if (!el) continue;
        const cs = getComputedStyle(el);
        if (cs.overflowY === "auto" || cs.overflowY === "scroll") el.scrollTop = el.scrollHeight;
      }
      const pane = document.querySelector(".ios-pad-pane.is-settings");
      const about = [...pane.querySelectorAll("[data-settings-section]")]
        .find((el) => el.getAttribute("data-settings-section") === "about");
      const p = pane.getBoundingClientRect();
      const a = about.getBoundingClientRect();
      return { aboutInsidePane: a.top >= p.top - 1 && a.bottom <= p.bottom + 1 };
    });
    check("ipad probe finds About inside the pane after scrolling", ipadScrolled.aboutInsidePane, true);
}
