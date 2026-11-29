#!/usr/bin/env node
// Apple review acceptance harness (workstream D, read-only on product source).
//
// Independent, machine-checkable acceptance suite for the MSO Apple OS shell.
// Runs against a production `vite build` served by vite preview and (optionally)
// the real Rust shell host, using synthetic fixtures only.
//
// Usage:
//   cd frontend/svelte && bun run build
//   node tests/apple-review-acceptance.mjs --out-dir=/tmp/opencode/qa-before
//   node tests/apple-review-acceptance.mjs --out-dir=/tmp/opencode/qa-after --label=after
//   node tests/apple-review-acceptance.mjs --origin=self-test   # verify the probes themselves
//   node tests/apple-review-acceptance.mjs --origin=rust --viewport=390,1440
//
// Exit code: 0 = all checks passed, 1 = at least one check failed, 2 = harness error.
//
// Checks per viewport x theme:
//   overflow      documentElement.scrollWidth <= innerWidth + 1
//   theme         the requested theme is actually applied to the document
//   not-loading   no visible aria-busy region, pending state or loading-only body text
//   dock-clear    last list row ends above the dock/tabbar top and inside the viewport
//   chrome-pinned top and bottom shell bars stay on screen while the list scrolls
//   sheet-scroll  phone sheets scroll an inner container, not the document (phone only)
//   files         folder navigation reaches the nested entry
//   keyboard      Tab reaches controls and :focus-visible paints an outline or box-shadow
//   settings      Appearance section renders real controls
//   targets       principal hit targets >= 44px (phone viewports only)
//
// Desktop-only checks (1024x768, 1440x900):
//   settings-panes-scroll   .settings-sidebar and .split-detail are each height-bounded by
//                           the window frame and scroll themselves instead of the .win-body
//   settings-about-reachable the last sidebar row ("About") lands inside the frame and above
//                            the dock after scrolling the sidebar
//   files-bounded           .files-body height <= .win-body height (+1). Run with 40
//                           entries so overflow is guaranteed; the shared 2-entry fixture
//                           fits by accident and hides the defect (161 vs 646).
//   files-inner-scroller    .files-body or its list owns the scroll (scrollHeight >
//                           clientHeight with overflow-y auto/scroll)
//   files-winbody-not-scroller  .win-body is not the scroll owner
//   files-chrome-visible    after scrolling the list, the Finder toolbar stays in the frame
//   files-fixture-entries   the 40-entry fixture actually rendered
//   (no ratio assertion: "body bigger than window" is the defect, not a pass)
//   prefs-error-visible     a malformed /api/prefs payload shows a readable error alert
//                           inside the window (separate explicit case, own fixture)
//   dock-non-overlap        the dock never overlaps the window frame (regression guard)
//
// iPad split (chrome=ios + device=ipad) at 1024x768 and 768x1024, both themes. Reached via
// the device switcher after reloading until no app window is open, because an open window
// hides .ios-home-stage and makes every iPad metric 0x0 (a false pass). A 0x0 split fails
// with "iPad split not laid out".
//   ipad-split              device form is ipad and the split box is laid out (>300x>200)
//   ipad-single-panel       below the 36rem container threshold only ONE panel is rendered
//   ipad-sidebar-scroll     .settings-sidebar is its own scroller and About stays in the pane
//   ipad-detail-scroll      .split-detail is its own scroller
//   ipad-files              .files-body fills >50% of its pane and both fixture entries render
//   ipad-overflow           no horizontal overflow
//   ipad-no-doc-scroll      the document itself does not scroll
//   ipad-scroll-to-end      About and Reduce motion stay inside their panes
//
// Every screenshot is rejected unless its pixel variance proves real content and its
// dimensions match the viewport, so a blank or cropped capture fails the run.
// --origin=self-test runs each probe against a synthetic DOM and asserts it both
// bites on the bad case and clears on the good case.
import assert from "node:assert/strict";
import { mkdirSync, existsSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchChromium } from "./_browser-launch.mjs";
import {
  RUST_BIN, attachErrorCollectors, startRustHost, startVitePreview, waitWorkspaceReady,
} from "./_os-matrix-servers.mjs";
import { createFilesFixture, installMalformedPrefs, stubServiceWorker } from "./apple-review-fixtures.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SVELTE_DIR = path.resolve(HERE, "..");

function parseArgs(argv) {
  const out = {
    outDir: "/tmp/opencode/qa-before",
    label: "before",
    origin: "vite",
    viewportsOnly: null,
  };
  for (const arg of argv.slice(2)) {
    const [key, value] = arg.replace(/^--/, "").split("=");
    if (key === "out-dir" && value) out.outDir = value;
    else if (key === "label" && value) out.label = value;
    else if (key === "origin" && value) out.origin = value;
    else if (key === "viewport" && value) out.viewportsOnly = value.split(",").map(Number);
  }
  return out;
}

const VIEWPORTS = [
  { name: "320x568", width: 320, height: 568, phone: true },
  { name: "390x844", width: 390, height: 844, phone: true },
  { name: "1024x768", width: 1024, height: 768, phone: false },
  { name: "1440x900", width: 1440, height: 900, phone: false },
];

const THEMES = ["dark", "light"];

// iPad split is reached through the device switcher, not through the viewport alone.
const IPAD_VIEWPORTS = [
  { name: "1024x768", width: 1024, height: 768 },
  { name: "768x1024", width: 768, height: 1024 },
];

const PRINCIPAL_TARGETS = [
  ".app-dock .dock-item",
  ".app-dock .macos-dock-btn",
  ".ios-dock-item",
  ".entry-row",
  ".ios-group-row",
  ".m3-list-row",
  ".sidebar-item",
  ".ios-glass-pill",
];

const TOP_BARS = [".macos-menubar", ".mobile-app-bar", ".taskbar", ".dash-header"];
const BOTTOM_BARS = [".app-dock", ".dock-shell", ".ios-dock-wrap", ".ios-home-indicator", ".taskbar"];

// ---------------------------------------------------------------------------
// screenshot analysis
// ---------------------------------------------------------------------------

async function analysePng(file, expected) {
  const sharp = (await import("sharp")).default;
  const meta = await sharp(file).metadata();
  const image = sharp(file).removeAlpha().resize(320, 320, { fit: "inside" });
  const { data, info } = await image.raw().toBuffer({ resolveWithObject: true });
  const buckets = new Set();
  const luminance = [];
  for (let i = 0; i < data.length; i += info.channels) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    buckets.add(`${r >> 3},${g >> 3},${b >> 3}`);
    luminance.push(0.2126 * r + 0.7152 * g + 0.0722 * b);
  }
  const mean = luminance.reduce((a, v) => a + v, 0) / luminance.length;
  const variance = luminance.reduce((a, v) => a + (v - mean) ** 2, 0) / luminance.length;
  return {
    width: meta.width ?? 0,
    height: meta.height ?? 0,
    dimensionsMatchViewport: expected ? meta.width === expected.width && meta.height === expected.height : null,
    distinctColourBuckets: buckets.size,
    lumaStdDev: Number(Math.sqrt(variance).toFixed(2)),
  };
}

// ---------------------------------------------------------------------------
// page probes (all evaluated inside the browser)
// ---------------------------------------------------------------------------

function probeOverflow() {
  return {
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    bodyScrollWidth: document.body.scrollWidth,
    overflowing: [...document.querySelectorAll("body *")]
      .filter((el) => {
        const cs = getComputedStyle(el);
        if (cs.position === "fixed" || cs.visibility === "hidden" || cs.display === "none") return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && (r.right > window.innerWidth + 1 || r.left < -1);
      })
      .slice(0, 6)
      .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(" ")[0]}`),
  };
}

function probeEntryScroller() {
  const entries = [...document.querySelectorAll("[data-entry-open]")];
  if (entries.length === 0) return { found: false };
  const last = entries.at(-1);
  const first = entries[0];
  let scroller = last.parentElement;
  let node = last.parentElement;
  let scrollerKind = "none";
  while (node && node !== document.body) {
    const cs = getComputedStyle(node);
    if ((cs.overflowY === "auto" || cs.overflowY === "scroll") && node.scrollHeight > node.clientHeight + 4) {
      scroller = node;
      scrollerKind = "element";
      break;
    }
    node = node.parentElement;
  }
  if (scrollerKind === "none") {
    const docScroller = document.scrollingElement;
    if (docScroller && docScroller.scrollHeight > docScroller.clientHeight + 4) {
      scroller = docScroller;
      scrollerKind = "document";
    }
  }
  return {
    found: true,
    count: entries.length,
    firstName: first.getAttribute("data-entry-open"),
    lastName: last.getAttribute("data-entry-open"),
    scrollerKind,
    scrollerTag: scrollerKind === "document" ? "html" : `${scroller.tagName.toLowerCase()}.${String(scroller.className).split(" ")[0]}`,
    beforeScrollTop: scroller.scrollTop,
    maxScrollTop: Math.max(0, scroller.scrollHeight - scroller.clientHeight),
  };
}

function scrollEntryListToEnd() {
  const entries = [...document.querySelectorAll("[data-entry-open]")];
  if (entries.length === 0) return false;
  let node = entries.at(-1).parentElement;
  while (node && node !== document.body) {
    const cs = getComputedStyle(node);
    if ((cs.overflowY === "auto" || cs.overflowY === "scroll") && node.scrollHeight > node.clientHeight + 4) {
      node.scrollTop = node.scrollHeight;
      return true;
    }
    node = node.parentElement;
  }
  const doc = document.scrollingElement;
  if (doc) { doc.scrollTop = doc.scrollHeight; return true; }
  return false;
}

function probeDockClearance({ topBars, bottomBars }) {
  const entries = [...document.querySelectorAll("[data-entry-open]")];
  const last = entries.at(-1);
  if (!last) return { found: false };
  const visible = (el) => {
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const bars = (selectors) => selectors
    .flatMap((sel) => [...document.querySelectorAll(sel)])
    .filter(visible)
    .map((el) => {
      const r = el.getBoundingClientRect();
      return { selector: String(el.className).split(" ")[0], top: r.top, bottom: r.bottom, height: r.height };
    });
  const tops = bars(topBars);
  const bottoms = bars(bottomBars);
  const lastRect = last.getBoundingClientRect();
  const dockTop = bottoms.length > 0 ? Math.min(...bottoms.map((b) => b.top)) : window.innerHeight;
  const headerBottom = tops.length > 0 ? Math.max(...tops.map((b) => b.bottom)) : 0;
  // A bar parked outside the viewport makes the clearance comparison meaningless, so it
  // is reported separately instead of silently satisfying the header constraint.
  const barsOnScreen = tops.every((b) => b.bottom > 0) && bottoms.every((b) => b.top < window.innerHeight);
  return {
    found: true,
    lastName: last.getAttribute("data-entry-open"),
    lastRect: { top: lastRect.top, bottom: lastRect.bottom },
    headerBottom,
    dockTop,
    bottomBars: bottoms,
    topBars: tops,
    barsOnScreen,
    clearsDock: lastRect.bottom <= dockTop + 1,
    clearsHeader: barsOnScreen && lastRect.top >= headerBottom - 1,
    insideViewport: lastRect.bottom <= window.innerHeight + 1 && lastRect.top >= -1,
  };
}

// A phone sheet keeps its own scroll container: the page behind it must not scroll,
// otherwise the sticky app bar (Back) leaves the viewport with the content.
function probeSheetScrollOwner() {
  const doc = document.scrollingElement ?? document.documentElement;
  const bounded = [...document.querySelectorAll(".ios-sheet-windows, .ios-main, .window-area")]
    .filter((el) => {
      const cs = getComputedStyle(el);
      return (cs.overflowY === "auto" || cs.overflowY === "scroll")
        && el.scrollHeight > el.clientHeight + 4
        && el.clientHeight > 0;
    })
    .map((el) => ({
      selector: String(el.className).split(" ")[0],
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    }));
  return {
    documentScrollHeight: doc?.scrollHeight ?? 0,
    documentClientHeight: doc?.clientHeight ?? window.innerHeight,
    documentScrolls: (doc?.scrollHeight ?? 0) > (doc?.clientHeight ?? window.innerHeight) + 4,
    boundedScrollers: bounded,
  };
}

// The shell chrome must stay on screen while the list scrolls. A bar that leaves the
// viewport means the whole page scrolled instead of the list, which strands the
// Back control of a phone sheet.
function probeChromePinned({ topBars, bottomBars }) {
  const visible = (el) => {
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const measure = (selectors) => selectors
    .flatMap((sel) => [...document.querySelectorAll(sel)])
    .filter(visible)
    .map((el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        selector: String(el.className).split(" ")[0],
        position: cs.position,
        top: Math.round(r.top),
        bottom: Math.round(r.bottom),
        onScreen: r.bottom > 0 && r.top < window.innerHeight,
      };
    });
  const tops = measure(topBars);
  const bottoms = measure(bottomBars);
  const offscreen = [...tops, ...bottoms].filter((bar) => !bar.onScreen);
  return {
    topBars: tops,
    bottomBars: bottoms,
    offscreen,
    pinned: offscreen.length === 0,
    documentScrollTop: Math.round(document.scrollingElement?.scrollTop ?? 0),
    documentScrollRange: Math.max(0, (document.scrollingElement?.scrollHeight ?? 0) - (document.scrollingElement?.clientHeight ?? 0)),
  };
}

// Desktop panes live inside one .win-body scroller today, so a long sidebar or detail
// list drags the whole window chrome. Each pane must own its scroll when it overflows.
function probePaneScrollers() {
  const visible = (el) => {
    if (!el) return false;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const describe = (sel) => {
    const el = document.querySelector(sel);
    if (!visible(el)) return { selector: sel, present: false };
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return {
      selector: sel,
      present: true,
      overflowY: cs.overflowY,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      scrollTop: Math.round(el.scrollTop),
      overflowAmount: Math.max(0, el.scrollHeight - el.clientHeight),
      scrollsWhenOverflowing: (cs.overflowY === "auto" || cs.overflowY === "scroll")
        && (el.scrollHeight <= el.clientHeight + 4 || el.scrollTop > 0),
      top: Math.round(r.top),
      bottom: Math.round(r.bottom),
    };
  };
  const about = [...document.querySelectorAll("[data-settings-section]")]
    .find((el) => el.getAttribute("data-settings-section") === "about");
  const aboutEl = visible(about) ? about : null;
  const aboutRect = aboutEl ? aboutEl.getBoundingClientRect() : null;
  // The scrollable list is .sidebar-nav on the integrated build; .settings-sidebar is
  // overflow: hidden chrome around it. Fall back to the aside for pre-fix trees.
  const navEl = document.querySelector(".settings-sidebar .sidebar-nav:not(#settings-narrow-list)")
    ?? document.querySelector(".settings-sidebar nav")
    ?? document.querySelector(".settings-sidebar");
  const navScrolls = navEl
    ? ["auto", "scroll"].includes(getComputedStyle(navEl).overflowY)
      && navEl.scrollHeight > navEl.clientHeight + 4
    : false;
  const frame = document.querySelector(".win-frame");
  const frameRect = frame ? frame.getBoundingClientRect() : null;
  const dock = document.querySelector(".app-dock");
  const dockRect = dock ? dock.getBoundingClientRect() : null;
  return {
    sidebar: describe(".settings-sidebar"),
    navList: describe(".settings-sidebar .sidebar-nav:not(#settings-narrow-list), .settings-sidebar nav"),
    detail: document.querySelector(".split-detail") ? describe(".split-detail") : describe(".settings-main"),
    winBody: describe(".win-body"),
    aboutItem: aboutRect
      ? {
        top: Math.round(aboutRect.top),
        bottom: Math.round(aboutRect.bottom),
        // A row inside an unbounded pane is off-screen but still in the page, so
        // reachability also requires a real scroll container that has been scrolled.
        reachable: Boolean(frameRect && dockRect)
          && ((aboutRect.top >= frameRect.top - 1
            && aboutRect.bottom <= frameRect.bottom + 1
            && aboutRect.bottom <= dockRect.top + 1)
            || (navScrolls
              && navEl.scrollTop > 0
              && aboutRect.bottom <= frameRect.bottom + 1
              && aboutRect.bottom <= dockRect.top + 1)),
        sidebarScrolls: navScrolls,
      }
      : { present: false },
    frameBottom: frameRect ? Math.round(frameRect.bottom) : null,
    dockTop: dockRect ? Math.round(dockRect.top) : null,
  };
}

// Scroll every pane and its ancestors to the end so the last row can be inspected.
function scrollPanesToEnd() {
  const targets = document.querySelectorAll(".settings-sidebar .sidebar-nav, .settings-sidebar, .split-detail, .settings-main, .win-body, .files-main, .entry-list, .entry-pane, .files-body");
  for (const el of targets) {
    const cs = getComputedStyle(el);
    if (cs.overflowY === "auto" || cs.overflowY === "scroll") el.scrollTop = el.scrollHeight;
  }
}

// Files mechanism probe. The defect is structural, not a ratio: .files-body is unbounded
// and grows with content, so it pushes .win-body into scrolling and drags the Finder
// chrome out of the window. Every assertion here is a mechanism, never a size comparison.
function probeFilesMechanism() {
  const measure = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return {
      top: Math.round(r.top),
      bottom: Math.round(r.bottom),
      height: Math.round(r.height),
      overflowY: cs.overflowY,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      scrollTop: Math.round(el.scrollTop),
      scrolls: (cs.overflowY === "auto" || cs.overflowY === "scroll")
        && el.scrollHeight > el.clientHeight + 1,
      isOverflowing: el.scrollHeight > el.clientHeight + 1,
    };
  };
  const frame = document.querySelector(".win-frame");
  const frameRect = frame ? frame.getBoundingClientRect() : null;
  const chrome = document.querySelector(
    ".files-shell .finder-toolbar, .files-shell .explorer-cmdbar, .files-shell .explorer-addr-row, .files-shell .files-chrome-header",
  );
  const chromeRect = chrome ? chrome.getBoundingClientRect() : null;
  const dockRect = document.querySelector(".app-dock")?.getBoundingClientRect() ?? null;
  const rows = [...document.querySelectorAll(".files-body [data-entry-open]")];
  const lastRow = rows.at(-1);
  const lastRect = lastRow ? lastRow.getBoundingClientRect() : null;
  return {
    winBody: measure(".win-body"),
    filesBody: measure(".files-body"),
    filesMain: measure(".files-main"),
    list: measure(".entry-list"),
    pane: measure(".entry-pane"),
    frame: frameRect ? { top: Math.round(frameRect.top), bottom: Math.round(frameRect.bottom) } : null,
    dockTop: dockRect ? Math.round(dockRect.top) : null,
    chrome: chromeRect
      ? { className: String(chrome.className).split(" ")[0], top: Math.round(chromeRect.top), bottom: Math.round(chromeRect.bottom) }
      : null,
    entryCount: rows.length,
    renderedNames: rows.map((el) => el.getAttribute("data-entry-open")),
    lastRow: lastRect
      ? { name: lastRow.getAttribute("data-entry-open"), top: Math.round(lastRect.top), bottom: Math.round(lastRect.bottom) }
      : null,
  };
}

// iPhone Home Screen: the primary grid is intentionally a subset with an App Library
// entry for the rest. The contract is a sane tile count plus a working library, never
// "every app is a tile".
function probeIphoneHome() {
  const grid = document.querySelector(".ios-app-grid");
  const tiles = [...(grid?.querySelectorAll(".ios-app-tile") ?? [])];
  const libraryEntry = document.querySelector(".ios-app-tile[aria-controls='ios-app-library']")
    ?? document.querySelector(".ios-library-tile-entry");
  return {
    hasGrid: Boolean(grid),
    tileCount: tiles.length,
    tileLabels: tiles.map((el) => (el.getAttribute("aria-label") ?? "").slice(0, 28)),
    libraryEntryPresent: Boolean(libraryEntry),
    libraryAriaLabel: libraryEntry?.getAttribute("aria-label") ?? null,
    libraryExpanded: libraryEntry?.getAttribute("aria-expanded") ?? null,
    doc: {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    },
  };
}

// After opening the library: does it list the remaining apps as buttons?
function probeAppLibrary() {
  const sheet = document.querySelector("#ios-app-library");
  if (!sheet) return { open: false };
  const r = sheet.getBoundingClientRect();
  const buttons = [...sheet.querySelectorAll("button[aria-label], button.ios-app-tile, .ios-library-tile")]
    .filter((el) => {
      const cs = getComputedStyle(el);
      const b = el.getBoundingClientRect();
      return cs.display !== "none" && cs.visibility !== "hidden" && b.width > 0 && b.height > 0;
    });
  return {
    open: r.width > 0 && r.height > 0,
    width: Math.round(r.width),
    height: Math.round(r.height),
    title: sheet.querySelector("#ios-library-title")?.textContent?.trim() ?? null,
    itemCount: buttons.length,
    labels: buttons.map((el) => (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 24)).slice(0, 8),
  };
}

// Scroll the file list (or whatever claims to scroll it) to its end.
function scrollFilesToEnd() {
  const candidates = [
    document.querySelector(".files-main"),
    document.querySelector(".files-body .entry-list"),
    document.querySelector(".files-body .entry-pane"),
    document.querySelector(".files-body"),
    document.querySelector(".win-body"),
  ].filter(Boolean);
  for (const el of candidates) {
    const cs = getComputedStyle(el);
    if (cs.overflowY === "auto" || cs.overflowY === "scroll") el.scrollTop = el.scrollHeight;
  }
}

// Preferences error surface: a malformed /api/prefs payload must show a readable error
// pane inside the window, not an empty frame. The error is read from the alert region,
// not from any incidental word in the surrounding help text.
function probePrefsError() {
  const root = document.querySelector("[data-settings-state]");
  const frame = document.querySelector(".win-frame");
  const frameRect = frame ? frame.getBoundingClientRect() : null;
  const text = (root?.innerText ?? "").trim();
  const alerts = [...document.querySelectorAll("[data-settings-state] [role='alert']")]
    .map((el) => {
      const r = el.getBoundingClientRect();
      return {
        text: (el.textContent ?? "").trim().slice(0, 160),
        top: Math.round(r.top),
        bottom: Math.round(r.bottom),
        visible: r.width > 0 && r.height > 0,
      };
    });
  const visibleAlerts = alerts.filter((a) => a.visible && a.text.length > 0);
  const errorText = visibleAlerts.map((a) => a.text).join(" | ");
  const rootRect = root ? root.getBoundingClientRect() : null;
  const alertInsideWindow = visibleAlerts.length > 0
    && Boolean(frameRect)
    && visibleAlerts.every((a) => a.top >= frameRect.top - 1 && a.bottom <= frameRect.bottom + 1);
  return {
    state: root?.getAttribute("data-settings-state") ?? null,
    hasErrorText: errorText.length > 0,
    errorText,
    textLength: text.length,
    rootRect: rootRect
      ? { top: Math.round(rootRect.top), bottom: Math.round(rootRect.bottom) }
      : null,
    frameRect: frameRect ? { top: Math.round(frameRect.top), bottom: Math.round(frameRect.bottom) } : null,
    insideWindow: Boolean(rootRect && frameRect)
      && rootRect.top >= frameRect.top - 1
      && rootRect.bottom <= frameRect.bottom + 1,
    alertInsideWindow,
    alerts,
  };
}

// Bounded phone sheet: tall content must scroll inside .ios-sheet-windows while the
// document stays fixed and the app bar stays on screen. Asserted as a mechanism, never
// as a coincidence of a short fixture.
function probeSheetBounded() {
  const doc = document.scrollingElement ?? document.documentElement;
  const sheet = document.querySelector(".ios-sheet-windows");
  const bar = document.querySelector(".mobile-app-bar");
  const barRect = bar ? bar.getBoundingClientRect() : null;
  const sheetCs = sheet ? getComputedStyle(sheet) : null;
  return {
    documentScrollHeight: doc?.scrollHeight ?? 0,
    documentClientHeight: doc?.clientHeight ?? 0,
    documentScrolls: (doc?.scrollHeight ?? 0) > (doc?.clientHeight ?? 0) + 1,
    sheetScroller: sheet ? {
      overflowY: sheetCs.overflowY,
      scrollHeight: sheet.scrollHeight,
      clientHeight: sheet.clientHeight,
      scrollTop: Math.round(sheet.scrollTop),
      isScroller: (sheetCs.overflowY === "auto" || sheetCs.overflowY === "scroll")
        && sheet.scrollHeight > sheet.clientHeight + 1,
    } : null,
    contentFits: Boolean(sheet) && sheet.scrollHeight <= sheet.clientHeight + 1,
    bar: barRect
      ? { top: Math.round(barRect.top), bottom: Math.round(barRect.bottom), position: getComputedStyle(bar).position }
      : null,
    barOnScreen: Boolean(barRect)
      && barRect.bottom > 0
      && barRect.top < window.innerHeight
      && barRect.top >= -1,
  };
}

// iPhone Files header: one search affordance, no dead tab bar.
function probeIphoneFilesHeader() {
  const shell = document.querySelector(".files-shell");
  if (!shell) return { found: false };
  const searchCount = [...shell.querySelectorAll("input[type='search'], input[placeholder*='earch'], .find-search-input")]
    .filter((el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && cs.display !== "none" && cs.visibility !== "hidden";
    }).length;
  return {
    found: true,
    searchCount,
    tabbarCount: shell.querySelectorAll(".ios-tabbar, .files-tabbar").length,
    actionsToggle: shell.querySelectorAll("[aria-label*='Actions'], .ios-actions-toggle").length,
    searchPlaceholders: [...shell.querySelectorAll("input[type='search'], input[placeholder*='earch']")]
      .map((el) => el.getAttribute("placeholder") ?? ""),
  };
}

// Invariant: the dock sits below the window frame. Recorded so nobody "fixes" a phantom
// overlap, and so a real one is caught immediately.
function probeDockNonOverlap() {
  const frame = document.querySelector(".win-frame");
  const dock = document.querySelector(".app-dock");
  if (!frame || !dock) return { found: false };
  const frameRect = frame.getBoundingClientRect();
  const dockRect = dock.getBoundingClientRect();
  const overlapPx = Math.round(Math.min(frameRect.bottom, dockRect.bottom) - Math.max(frameRect.top, dockRect.top));
  const horizontalOverlap = Math.min(frameRect.right, dockRect.right) - Math.max(frameRect.left, dockRect.left);
  return {
    found: true,
    frameBottom: Math.round(frameRect.bottom),
    dockTop: Math.round(dockRect.top),
    verticalGap: Math.round(dockRect.top - frameRect.bottom),
    horizontalOverlap: Math.round(Math.max(0, horizontalOverlap)),
    overlaps: overlapPx > 0 && horizontalOverlap > 0,
  };
}

// iPad split (chrome=ios + device=ipad) renders Settings beside Files in one pane each.
// Everything here is measured inside a pane, never at document level: the panes are the
// only real layout unit on this surface.
function probeIpadSplit() {
  const box = (el) => {
    if (!el) return null;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return {
      width: Math.round(r.width),
      height: Math.round(r.height),
      top: Math.round(r.top),
      bottom: Math.round(r.bottom),
      overflowY: cs.overflowY,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      scrollTop: Math.round(el.scrollTop),
    };
  };
  const split = document.querySelector(".ios-pad-split");
  const settingsPane = document.querySelector(".ios-pad-pane.is-settings");
  const filesPane = document.querySelector(".ios-pad-pane.is-files");
  const sidebar = settingsPane?.querySelector(".settings-sidebar") ?? null;
  // On the integrated build the scrollable list is .sidebar-nav, which sits BELOW the
  // 36rem container threshold; the aside itself is overflow: hidden by design.
  const navList = settingsPane?.querySelector(".settings-sidebar .sidebar-nav")
    ?? settingsPane?.querySelector(".settings-sidebar nav")
    ?? null;
  const detail = settingsPane?.querySelector(".split-detail") ?? null;
  const about = [...(settingsPane?.querySelectorAll("[data-settings-section]") ?? [])]
    .find((el) => el.getAttribute("data-settings-section") === "about") ?? null;
  const reduceMotion = [...(settingsPane?.querySelectorAll("*") ?? [])]
    .filter((el) => ["LABEL", "SPAN", "P"].includes(el.tagName))
    .find((el) => /^\s*Reduce motion\s*$/.test(el.textContent ?? "")) ?? null;
  const filesBody = filesPane?.querySelector(".files-body") ?? null;
  const filesMain = filesPane?.querySelector(".files-main") ?? null;
  // Only selectors this build actually uses: the fixture has 2 entries, so counts are
  // compared against the fixture, never against a guessed total.
  const entrySelectors = ["[data-entry-open]", "[data-entry]", ".files-row", "tr", ".entry-item"];
  const entryCounts = Object.fromEntries(
    entrySelectors.map((sel) => [sel, filesPane ? filesPane.querySelectorAll(sel).length : -1]),
  );
  const paneBox = box(filesPane);
  const containerWidth = settingsPane ? Math.round(settingsPane.getBoundingClientRect().width) : 0;
  // A sidebar explicitly display:none is the one-panel design, not a rendered panel.
  const sidebarRendered = Boolean(sidebar)
    && getComputedStyle(sidebar).display !== "none"
    && sidebar.getBoundingClientRect().height > 0;
  const detailRendered = Boolean(detail && detail.getBoundingClientRect().height > 0);
  const paneScroller = [sidebar, detail, settingsPane].find((el) => el
    && ["auto", "scroll"].includes(getComputedStyle(el).overflowY)
    && el.scrollHeight > el.clientHeight + 4) ?? null;
  const describeScroller = (el) => (el ? {
    overflowY: getComputedStyle(el).overflowY,
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
    scrollTop: Math.round(el.scrollTop),
    isScroller: ["auto", "scroll"].includes(getComputedStyle(el).overflowY)
      && el.scrollHeight > el.clientHeight + 4,
  } : null);
  const withinPane = (el, pane = settingsPane) => {
    if (!el || !pane) return false;
    const r = el.getBoundingClientRect();
    const p = pane.getBoundingClientRect();
    return r.top >= p.top - 1 && r.bottom <= p.bottom + 1;
  };
  // Both fixture entries must be rendered inside the Files body, not merely present on the
  // page. Names come from the shared fixture: "projects" (dir) and "notes.txt" (file).
  const renderedNames = [...(filesBody?.querySelectorAll("[data-entry-open]") ?? [])]
    .map((el) => el.getAttribute("data-entry-open"));
  return {
    deviceForm: document.querySelector("[data-device-form]")?.getAttribute("data-device-form") ?? null,
    chrome: document.querySelector(".workspace")?.getAttribute("data-chrome") ?? null,
    split: box(split),
    settingsPane: box(settingsPane),
    filesPane: box(filesPane),
    containerWidth,
    // Below the 36rem container threshold Settings must show one panel, not two stacked.
    underSinglePanelThreshold: containerWidth > 0 && containerWidth < 576,
    bothPanelsRendered: sidebarRendered && detailRendered,
    sidebar: box(sidebar),
    detail: box(detail),
    sidebarScroller: describeScroller(navList ?? sidebar),
    sidebarAsideScroller: describeScroller(sidebar),
    sidebarDisplay: sidebar ? getComputedStyle(sidebar).display : null,
    navListRendered: Boolean(navList && navList.getBoundingClientRect().height > 0),
    detailScroller: describeScroller(detail),
    paneScrollerClass: paneScroller ? String(paneScroller.className).split(" ")[0] : null,
    about: box(about),
    aboutInsidePane: withinPane(about),
    reduceMotion: box(reduceMotion),
    reduceMotionInsidePane: withinPane(reduceMotion),
    entryCounts,
    entryCount: entryCounts["[data-entry-open]"],
    renderedNames,
    bothFixtureEntriesRendered: renderedNames.includes("projects") && renderedNames.includes("notes.txt"),
    filesBody: box(filesBody),
    filesMain: box(filesMain),
    // Fill is judged on whichever container the build actually uses as the file pane.
    filesBodyFills: Boolean(filesMain ?? filesBody)
      && (filesMain ?? filesBody).clientHeight > paneBox.height * 0.5,
    filesBodyRatio: (filesMain ?? filesBody) && paneBox && paneBox.height > 0
      ? Number(((filesMain ?? filesBody).clientHeight / paneBox.height).toFixed(3))
      : null,
    filesPaneScroller: describeScroller(filesMain ?? filesBody),
    doc: {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      scrollHeight: document.documentElement.scrollHeight,
      clientHeight: document.documentElement.clientHeight,
    },
  };
}

// Scroll each pane independently to its own end, so "reachable" means reachable by
// scrolling that panel, not by dragging the whole page.
function scrollIpadPanesToEnd() {
  const panes = [
    document.querySelector(".ios-pad-pane.is-settings .settings-sidebar"),
    document.querySelector(".ios-pad-pane.is-settings .split-detail"),
    document.querySelector(".ios-pad-pane.is-settings"),
    document.querySelector(".ios-pad-pane.is-files .files-main"),
    document.querySelector(".ios-pad-pane.is-files .entry-list"),
    document.querySelector(".ios-pad-pane.is-files .win-body"),
    document.querySelector(".ios-pad-pane.is-files"),
  ].filter(Boolean);
  for (const el of panes) {
    const cs = getComputedStyle(el);
    if (cs.overflowY === "auto" || cs.overflowY === "scroll") el.scrollTop = el.scrollHeight;
  }
}

// Enter the iPad split state: the route restores an open app window, and while any window
// is open .ios-home-stage is hidden so every iPad metric measures 0x0. Reload until no
// window remains, then pick the iPad device segment.
async function enterIpadSplit(page, origin, reloadUntilNoWindows) {
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  await waitWorkspaceReady(page);
  const cleared = await reloadUntilNoWindows(page);
  const button = page.locator('[data-device-btn="ipad"]').first();
  const hasButton = (await button.count()) > 0;
  if (!hasButton) return { entered: false, reason: "iPad device button not rendered", cleared };
  await button.click();
  await page.waitForTimeout(1000);
  const state = await page.evaluate(probeIpadSplit);
  const laidOut = state.deviceForm === "ipad"
    && Boolean(state.split)
    && state.split.width > 300
    && state.split.height > 200;
  return {
    entered: laidOut,
    cleared,
    reason: laidOut ? null : "iPad split not laid out",
    state,
  };
}

function probeThemeApplied(expected) {
  const root = document.documentElement;
  const cs = getComputedStyle(root);
  return {
    expected,
    datasetTheme: root.dataset.theme ?? null,
    colorScheme: cs.colorScheme,
    bodyBg: getComputedStyle(document.body).backgroundColor,
    textColour: getComputedStyle(document.body).color,
    applied: (root.dataset.theme ?? null) === expected,
  };
}

function probePrincipalTargets(selectors) {
  const visible = (el) => {
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const seen = new Set();
  const found = [];
  for (const sel of selectors) {
    for (const el of document.querySelectorAll(sel)) {
      if (!visible(el) || seen.has(el)) continue;
      seen.add(el);
      const r = el.getBoundingClientRect();
      found.push({
        selector: sel,
        label: (el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 32),
        width: Math.round(r.width),
        height: Math.round(r.height),
      });
    }
  }
  return { total: found.length, undersized: found.filter((t) => t.width < 44 || t.height < 44) };
}

function probeLoadingState() {
  const bodyText = document.body.innerText || "";
  const busy = [...document.querySelectorAll("[aria-busy='true']")]
    .filter((el) => {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return cs.display !== "none" && cs.visibility !== "hidden" && r.width > 0 && r.height > 0;
    })
    .map((el) => String(el.className).split(" ")[0]);
  const pendingStates = [...document.querySelectorAll("[data-files-state='loading'],[data-settings-state='loading']")]
    .map((el) => `${el.getAttribute("data-files-state") ? "files" : "settings"}:loading`);
  const spinner = [...document.querySelectorAll("[role='progressbar'], .spinner")].filter((el) => {
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return cs.display !== "none" && cs.visibility !== "hidden" && r.width > 0 && r.height > 0;
  }).length;
  return {
    busy,
    pendingStates,
    spinnerCount: spinner,
    hasOnlyLoadingText: /^\s*Loading\.{0,3}\s*$/i.test(bodyText.trim()),
    stuck: busy.length > 0 || pendingStates.length > 0 || spinner > 0,
  };
}

function probeFocus() {
  const el = document.activeElement;
  if (!el || el === document.body) return { tag: "BODY", reached: false };
  const cs = getComputedStyle(el);
  const outlineVisible = cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0;
  const shadowVisible = cs.boxShadow !== "none" && cs.boxShadow.trim() !== "";
  return {
    tag: el.tagName.toLowerCase(),
    role: el.getAttribute("role"),
    label: (el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 40),
    focusVisible: el.matches(":focus-visible"),
    outlineWidth: cs.outlineWidth,
    outlineStyle: cs.outlineStyle,
    outlineColor: cs.outlineColor,
    boxShadow: cs.boxShadow,
    reached: true,
    paintsIndicator: outlineVisible || shadowVisible,
  };
}

// Deterministic probe verification against a synthetic DOM: every probe must both
// detect the bad case and accept the good case, so a green run cannot be vacuous.
async function selfTest(browser) {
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
    );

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
  } finally {
    await page.close();
  }
  return results;
}

// ---------------------------------------------------------------------------
// driver
// ---------------------------------------------------------------------------

async function main() {
  const args = parseArgs(process.argv);
  const outDir = path.resolve(args.outDir);
  mkdirSync(outDir, { recursive: true });

  const report = {
    harness: "apple-review-acceptance",
    label: args.label,
    origin: args.origin,
    outDir,
    startedAt: new Date().toISOString(),
    buildPresent: existsSync(path.join(SVELTE_DIR, "build/index.html")),
    rustBinaryAvailable: existsSync(RUST_BIN),
    checks: [],
    defects: [],
    screenshots: [],
    pageErrors: [],
    pass: false,
  };

  const record = (check, status, details, defect = null) => {
    report.checks.push({ check, status, ...details });
    if (status === "fail") {
      report.defects.push({ check, ...(defect ?? details) });
    }
  };

  // 40 entries, so the Files body is guaranteed to overflow. With the shared 2-entry
  // fixture the body fits by accident and the unbounded-body defect is invisible.
  const { server: backendServer, state: fixtureState } = createFilesFixture(40);
  let vite = null;
  let rust = null;
  let browser = null;

  try {
    backendServer.listen(0, "127.0.0.1");
    await once(backendServer, "listening");
    const apiOrigin = `http://127.0.0.1:${backendServer.address().port}`;

    vite = await startVitePreview(apiOrigin);
    rust = await startRustHost(apiOrigin);
    const origin = args.origin === "rust" ? rust?.origin ?? vite.origin : vite.origin;
    report.originResolved = origin;
    browser = await launchChromium();

    if (args.origin === "self-test") {
      const results = await selfTest(browser);
      const failed = results.filter((r) => !r.ok);
      report.checks = results.map((r) => ({ check: `self-test:${r.name}`, status: r.ok ? "pass" : "fail", ...r }));
      for (const r of failed) report.defects.push({ check: `self-test:${r.name}`, expected: r.expected, actual: r.actual });
      report.pass = failed.length === 0;
      console.log(JSON.stringify({ pass: report.pass, results }, null, 2));
      if (!report.pass) process.exitCode = 1;
      return;
    }

    const viewports = args.viewportsOnly
      ? VIEWPORTS.filter((v) => args.viewportsOnly.includes(v.width))
      : VIEWPORTS;

    for (const viewport of viewports) {
      for (const theme of THEMES) {
        const tag = `${viewport.name}-${theme}`;
        fixtureState.role = "viewer";
        fixtureState.prefs = {
          tweaks: { theme },
          quicklinks: [],
          updates: { auto: true, channel: "stable" },
          updatedAt: Date.now(),
        };

        const ctx = await browser.newContext({
          viewport: { width: viewport.width, height: viewport.height },
          colorScheme: theme,
          deviceScaleFactor: 1,
        });
        await stubServiceWorker(ctx);
        const page = await ctx.newPage();
        const errors = attachErrorCollectors(page);
        const failedRequests = { list: [] };
        page.on("response", (response) => {
          if (response.status() >= 400) failedRequests.list.push(`${response.status()} ${new URL(response.url()).pathname}`);
        });

        try {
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
            await folder.click();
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

          // ---- Keyboard: Tab + :focus-visible ------------------------------
          await page.goto(`${origin}/settings`, { waitUntil: "domcontentloaded" });
          await waitWorkspaceReady(page);
          await page.locator('[data-settings-state="ready"]').first().waitFor({ state: "visible", timeout: 12_000 });
          await page.waitForTimeout(300);
          await page.evaluate(() => {
            const main = document.querySelector("main#main-content");
            if (main) main.focus();
          });
          const focusStops = [];
          for (let i = 0; i < 28; i += 1) {
            await page.keyboard.press("Tab");
            const stop = await page.evaluate(probeFocus);
            if (stop.reached) focusStops.push(stop);
          }
          const distinctStops = new Set(focusStops.map((s) => `${s.tag}:${s.label}`)).size;
          const missingIndicator = focusStops.filter((s) => s.focusVisible && !s.paintsIndicator);
          const keyboardOk = distinctStops >= 8 && missingIndicator.length === 0;
          record(`keyboard@${tag}`, keyboardOk ? "pass" : "fail", {
            tabStops: focusStops.length,
            distinctStops,
            focusVisibleStops: focusStops.filter((s) => s.focusVisible).length,
            missingIndicator: missingIndicator.slice(0, 6),
            sample: focusStops.slice(0, 8).map((s) => `${s.tag}:${s.label}`),
          });

          // ---- Settings: Appearance ---------------------------------------
          const appearanceBtn = page.locator('[data-settings-section="appearance"]').first();
          await appearanceBtn.click();
          await page.waitForTimeout(450);
          const appearance = await page.evaluate(() => {
            const root = document.querySelector("[data-settings-state]");
            const themeLabels = [...document.querySelectorAll("#settings-theme-label, #settings-accent-label")]
              .map((el) => el.textContent.trim());
            const controls = [...document.querySelectorAll("[data-settings-state] select, [data-settings-state] input, [data-settings-state] button")]
              .filter((el) => {
                const cs = getComputedStyle(el);
                const r = el.getBoundingClientRect();
                return cs.display !== "none" && cs.visibility !== "hidden" && r.width > 0 && r.height > 0;
              }).length;
            return {
              variant: root?.getAttribute("data-settings-variant"),
              headingVisible: [...document.querySelectorAll("[data-settings-state] h1,[data-settings-state] h2")]
                .some((h) => /Appearance/i.test(h.textContent ?? "")),
              themeLabels,
              visibleControls: controls,
            };
          });
          const settingsOk = appearance.variant
            && appearance.themeLabels.length >= 1
            && appearance.visibleControls >= 3;
          record(`settings-appearance@${tag}`, settingsOk ? "pass" : "fail", appearance);
          await shoot(page, report, outDir, `${tag}-settings-appearance`, "settings appearance", viewport);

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

          // ---- Hit targets (phone viewports only) --------------------------
          if (viewport.phone) {
            await page.goto(`${origin}/files/home/demo`, { waitUntil: "domcontentloaded" });
            await waitWorkspaceReady(page);
            await page.locator('[data-files-state="ready"]').first().waitFor({ state: "visible", timeout: 12_000 });
            await page.waitForTimeout(300);
            const targets = await page.evaluate(probePrincipalTargets, PRINCIPAL_TARGETS);
            const small = targets.total > 0 && targets.undersized.length === 0;
            record(`targets@${tag}`, small ? "pass" : "fail", {
              total: targets.total,
              undersized: targets.undersized.slice(0, 10),
              undersizedCount: targets.undersized.length,
            });
          }

          if (errors.length > 0) {
            report.pageErrors.push({ tag, errors });
            record(`page-errors@${tag}`, "fail", { errors });
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          record(`harness@${tag}`, "fail", { error: message });
        } finally {
          await ctx.close();
        }
      }
    }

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
          });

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

    // ---- Malformed preferences must surface a readable error pane --------
    // Separate explicit case with a deliberately invalid /api/prefs payload. The good
    // fixture stays the default for every other check.
    {
      const tag = "prefs-error-1440x900-dark";
      installMalformedPrefs(backendServer);
      const ctx = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        colorScheme: "dark",
        deviceScaleFactor: 1,
      });
      const page = await ctx.newPage();
      try {
        await page.goto(`${origin}/settings`, { waitUntil: "domcontentloaded" });
        await waitWorkspaceReady(page);
        await page.locator("[data-settings-state]").first().waitFor({ state: "visible", timeout: 12_000 });
        await page.waitForFunction(
          () => document.querySelector("[data-settings-state]")?.getAttribute("data-settings-state") === "error",
          undefined,
          { timeout: 12_000 },
        ).catch(() => {});
        await page.waitForTimeout(300);
        const errorPane = await page.evaluate(probePrefsError);
        const ok = errorPane.state === "error"
          && errorPane.hasErrorText
          && errorPane.alertInsideWindow
          && errorPane.insideWindow;
        record(`prefs-error-visible@${tag}`, ok ? "pass" : "fail", errorPane);
        await shoot(page, report, outDir, `${tag}-settings`, "malformed prefs error pane", { width: 1440, height: 900 });
      } catch (err) {
        record(`prefs-error-visible@${tag}`, "fail", {
          error: err instanceof Error ? err.message : String(err),
        });
      } finally {
        await ctx.close();
      }
    }

    // ---- screenshot validation ------------------------------------------
    for (const shot of report.screenshots) {
      const file = path.join(outDir, shot.file);
      const stats = await analysePng(file, shot.viewport);
      const flat = stats.distinctColourBuckets < 12 || stats.lumaStdDev < 1.5;
      const wrongSize = stats.dimensionsMatchViewport === false;
      shot.stats = stats;
      shot.status = flat || wrongSize ? "fail" : "pass";
      if (flat || wrongSize) {
        report.defects.push({
          check: `screenshot@${shot.name}`,
          reason: flat ? "screenshot is blank or single-colour" : "screenshot dimensions do not match the viewport",
          ...stats,
        });
      }
    }
    record("screenshots", report.screenshots.every((s) => s.status === "pass") ? "pass" : "fail", {
      count: report.screenshots.length,
      flat: report.screenshots.filter((s) => s.status === "fail").map((s) => s.file),
    });

    report.pass = report.defects.length === 0;
  } finally {
    report.finishedAt = new Date().toISOString();
    writeFileSync(path.join(outDir, `acceptance-${args.label}.json`), `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify(report, null, 2));
    await browser?.close().catch(() => {});
    await stopProcess(rust?.proc);
    await stopProcess(vite?.proc);
    backendServer.closeAllConnections();
    await new Promise((resolve) => backendServer.close(resolve));
  }

  process.exitCode = report.pass ? 0 : 1;
  // Lingering preview/host children can hold the event loop open after the report is
  // written; every result is already on disk, so exit deterministically.
  process.exit(process.exitCode);
}

// SIGTERM, then SIGKILL if the child does not leave within 5s. A preview server that
// ignores SIGTERM otherwise hangs the whole run after its report is complete.
async function stopProcess(proc) {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return;
  const exited = once(proc, "exit").then(() => true).catch(() => true);
  proc.kill("SIGTERM");
  const timer = new Promise((resolve) => setTimeout(() => resolve(false), 5000));
  if (await Promise.race([exited, timer])) return;
  proc.kill("SIGKILL");
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 2000))]);
}

async function shoot(page, report, outDir, name, description, viewport) {
  const file = `${name}.png`;
  const target = path.join(outDir, file);
  await page.screenshot({ path: target, animations: "disabled" });
  report.screenshots.push({ name, file, description, viewport, path: target });
}

await main().catch((err) => {
  console.error(`[apple-review-acceptance] harness error: ${err instanceof Error ? err.stack : String(err)}`);
  process.exitCode = 2;
});
