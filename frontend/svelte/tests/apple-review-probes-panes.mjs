// Pane and Files probes for the Apple shell acceptance harness.
//
// Evaluated inside the browser. The Files checks are mechanism assertions, never size
// ratios: the defect is that `.files-body` grows with content and pushes `.win-body` into
// scrolling, which drags the Finder chrome out of the window. "Content fills the pane"
// would pass on that broken layout, so it is not asserted here.

// Desktop panes live inside one .win-body scroller today, so a long sidebar or detail
// list drags the whole window chrome. Each pane must own its scroll when it overflows.
export function probePaneScrollers() {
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
export function scrollPanesToEnd() {
  const targets = document.querySelectorAll(".settings-sidebar .sidebar-nav, .settings-sidebar, .split-detail, .settings-main, .win-body, .files-main, .entry-list, .entry-pane, .files-body");
  for (const el of targets) {
    const cs = getComputedStyle(el);
    if (cs.overflowY === "auto" || cs.overflowY === "scroll") el.scrollTop = el.scrollHeight;
  }
}

// Files mechanism probe. The defect is structural, not a ratio: .files-body is unbounded
// and grows with content, so it pushes .win-body into scrolling and drags the Finder
// chrome out of the window. Every assertion here is a mechanism, never a size comparison.
export function probeFilesMechanism() {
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
