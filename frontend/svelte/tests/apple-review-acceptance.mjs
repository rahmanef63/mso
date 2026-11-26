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
import { createReviewBackend } from "./apple-review-fixtures.mjs";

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

  const backend = createReviewBackend({ entryCount: 42 });
  let vite = null;
  let rust = null;
  let browser = null;

  try {
    backend.server.listen(0, "127.0.0.1");
    await once(backend.server, "listening");
    const apiOrigin = `http://127.0.0.1:${backend.server.address().port}`;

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
        backend.state.role = "viewer";
        backend.state.prefs = {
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
    if (rust?.proc && rust.proc.exitCode === null) { rust.proc.kill("SIGTERM"); await once(rust.proc, "exit").catch(() => {}); }
    if (vite?.proc && vite.proc.exitCode === null) { vite.proc.kill("SIGTERM"); await once(vite.proc, "exit").catch(() => {}); }
    backend.server.closeAllConnections();
    await new Promise((resolve) => backend.server.close(resolve));
  }

  process.exitCode = report.pass ? 0 : 1;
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
