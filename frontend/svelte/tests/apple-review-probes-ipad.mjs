// iPad split probes for the Apple shell acceptance harness.
//
// Evaluated inside the browser. An open app window hides `.ios-home-stage`, which makes
// every iPad metric read 0x0 and pass, so entering the split state is part of the probe
// contract: reload until no window remains, then seed the iOS shell override.

// iPad split (the iOS shell at tablet width) renders Settings beside Files in one pane
// each. Everything here is measured inside a pane, never at document level: the panes are
// the only real layout unit on this surface.
export function probeIpadSplit() {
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
export function scrollIpadPanesToEnd() {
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
// window remains, then persist the iOS shell override and reload into it.
export async function enterIpadSplit(page, origin, reloadUntilNoWindows, waitWorkspaceReady) {
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  await waitWorkspaceReady(page);
  const cleared = await reloadUntilNoWindows(page);
  if (!cleared.cleared) return { entered: false, reason: "open app windows remain after reload", cleared };
  // The floating device switcher is gone; the split preview is the iOS shell at tablet
  // width. Merge the override into sv:shell so other stored preferences survive.
  await page.evaluate(() => {
    const KEY = "sv:shell";
    let current = {};
    try {
      const parsed = JSON.parse(localStorage.getItem(KEY) ?? "{}");
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) current = parsed;
    } catch {
      // Corrupt preferences are replaced below; the override is the only seeded field.
    }
    localStorage.setItem(KEY, JSON.stringify({ ...current, override: "ios" }));
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator(".workspace").waitFor({ state: "visible", timeout: 10_000 });
  // The iPad split replaces the home surface, so the System Monitor marker that
  // waitWorkspaceReady requires is absent here. Wait for the split and its async panes.
  await page.locator(".ios-pad-split").waitFor({ state: "visible", timeout: 10_000 }).catch(() => {});
  await page.waitForFunction(() => {
    const settings = document.querySelector(".ios-pad-pane.is-settings");
    const files = document.querySelector(".ios-pad-pane.is-files");
    return Boolean(settings?.children.length && files?.children.length);
  }, undefined, { timeout: 10_000 }).catch(() => {});
  await page.waitForTimeout(300);
  const state = await page.evaluate(probeIpadSplit);
  const laidOut = state.deviceForm === "ipad"
    && Boolean(state.split)
    && state.split.width > 300
    && state.split.height > 200;
  const reason = laidOut
    ? null
    : state.chrome !== "ios"
      ? "iOS shell override did not stick"
      : "iPad split not laid out";
  return {
    entered: laidOut,
    cleared,
    reason,
    state,
  };
}
