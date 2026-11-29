// Theme, target-size, loading and focus probes for the Apple shell acceptance harness.
//
// Evaluated inside the browser, so each function stays self-contained.

export function probeThemeApplied(expected) {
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

export function probePrincipalTargets(selectors) {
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

export function probeLoadingState() {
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

export function probeFocus() {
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
