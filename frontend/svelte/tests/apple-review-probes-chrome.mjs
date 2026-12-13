// Shell chrome probes for the Apple shell acceptance harness.
//
// Evaluated inside the browser through `page.evaluate`, so each function stays
// self-contained: no imports, no closures over module state. A probe returns data and the
// caller decides pass/fail, which is what lets `--origin=self-test` prove that a probe both
// bites on a bad DOM and clears on a good one.

export function probeOverflow() {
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

export function probeEntryScroller() {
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

export function scrollEntryListToEnd() {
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

export function probeDockClearance({ topBars, bottomBars }) {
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
export function probeSheetScrollOwner() {
  const doc = document.scrollingElement ?? document.documentElement;
  // fb86381e moved open-app scrolling onto the focused window body, so measure the visible
  // window bodies first and keep the sheet element as the fallback for older shells.
  const bodies = [...document.querySelectorAll(".ios-sheet-windows .win-body")];
  const hosts = document.querySelectorAll(".ios-sheet-windows, .ios-main, .window-area");
  const bounded = [...bodies, ...hosts]
    .filter((el) => {
      const cs = getComputedStyle(el);
      return (cs.overflowY === "auto" || cs.overflowY === "scroll")
        && el.scrollHeight > el.clientHeight + 4 && el.clientHeight > 0;
    })
    .map((el) => ({ selector: String(el.className).split(" ")[0],
      scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }));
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
export function probeChromePinned({ topBars, bottomBars }) {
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
