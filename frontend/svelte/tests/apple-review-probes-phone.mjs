// Phone probes for the Apple shell acceptance harness.
//
// Evaluated inside the browser: the Home Screen grid plus App Library, the bounded sheet,
// the Files header, and the malformed-preferences error pane.

// iPhone Home Screen: the primary grid is intentionally a subset with an App Library
// entry for the rest. The contract is a sane tile count plus a working library, never
// "every app is a tile".
export function probeIphoneHome() {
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
export function probeAppLibrary() {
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
export function scrollFilesToEnd() {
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
export function probePrefsError() {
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

// Bounded phone sheet: tall content scrolls inside the focused window body of
// .ios-sheet-windows while the document stays fixed and the app bar stays on screen.
export function probeSheetBounded() {
  const doc = document.scrollingElement ?? document.documentElement;
  const root = document.querySelector(".ios-sheet-windows");
  const sheet = [...(root?.querySelectorAll(".win-body") ?? [])].find((el) => el.clientHeight > 0) ?? root;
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
export function probeIphoneFilesHeader() {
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
export function probeDockNonOverlap() {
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
