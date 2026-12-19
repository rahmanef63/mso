// Hydration marks observer: captures client-side hydration milestones and LCP.
// Injected before page scripts (installMarks) and evaluated after load (readMarks).

export function installMarks() {
  localStorage.setItem("sv:shell", JSON.stringify({ desktop: "macos", mobile: "ios" }));
  localStorage.setItem("mso:onboarding:v1", "done");

  window.__marks = {
    fcp: null,
    lcp: null,
    lcpTag: null,
    ttfb: null,
    lastJsDone: null,
    mounted: null,
    icons: null,
    interactive: null,
  };
  window.__perfLcpElement = null;

  try {
    new PerformanceObserver((list) => {
      const last = list.getEntries().pop();
      if (last) {
        window.__marks.lcp = Math.round(last.renderTime || last.loadTime || last.startTime);
        window.__marks.lcpTag = last.element ? last.element.tagName : null;
        window.__perfLcpElement = last.element ?? null;
      }
    }).observe({ type: "largest-contentful-paint", buffered: true });
  } catch {}

  const poll = () => {
    const now = Math.round(performance.now());
    if (window.__marks.mounted == null && document.querySelector("#main-content[data-shell]")) {
      window.__marks.mounted = now;
    }
    if (window.__marks.icons == null && document.querySelector(".app-dock [data-app-icon], .ios-grid-section [data-app-icon]")) {
      window.__marks.icons = now;
    }
    if (window.__marks.interactive == null && document.querySelector(".app-dock button:enabled [data-app-icon]")) {
      window.__marks.interactive = now;
    }
    // First contentful paint
    if (window.__marks.fcp == null) {
      const paint = performance.getEntriesByType("paint").find((e) => e.name === "first-contentful-paint");
      if (paint) window.__marks.fcp = Math.round(paint.startTime);
    }
    // Time to first byte
    if (window.__marks.ttfb == null) {
      const nav = performance.getEntriesByType("navigation")[0];
      if (nav && nav.responseStart > 0) window.__marks.ttfb = Math.round(nav.responseStart);
    }
    if (["mounted", "icons", "interactive", "fcp", "ttfb"].some((key) => window.__marks[key] == null)) requestAnimationFrame(poll);
  };
  requestAnimationFrame(poll);
}

export function readMarks() {
  const marks = { ...window.__marks };
  // Chromium can record a zero-byte preload hint alongside the actual script response.
  const js = performance.getEntriesByType("resource").filter((e) =>
    e.decodedBodySize > 0 && e.name.startsWith(location.origin + "/_app/immutable/") &&
    new URL(e.name).pathname.endsWith(".js"));
  if (js.length > 0) {
    let max = 0;
    for (const r of js) if (r.responseEnd > max) max = r.responseEnd;
    if (max > 0) marks.lastJsDone = Math.round(max);
  }
  const el = window.__perfLcpElement;
  let lcpElement = null;
  if (el) {
    const tag = el.tagName || "";
    const text = el.textContent ? el.textContent.trim().slice(0, 30) : "";
    lcpElement = tag + (text ? ` (${text})` : "");
  }
  return {
    ...marks,
    lcpElement: lcpElement ?? marks.lcpTag ?? null,
    firstLoadJsBytes: js.reduce((sum, r) => sum + (r.decodedBodySize || 0), 0),
    firstLoadJsFiles: js.length,
  };
}
