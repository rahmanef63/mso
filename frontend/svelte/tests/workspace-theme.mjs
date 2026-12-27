import assert from "node:assert/strict";
import { APP_SLUGS } from "../src/lib/shell/shell-registry.ts";

const preset = "modern-minimal";
const runtimeApps = new Set(["camoufox", "n8n", "t3"]);

export async function navigateToApp(page, app) {
  const slug = APP_SLUGS[app];
  assert.ok(slug, `Missing deep link for ${app}`);
  await page.evaluate((path) => {
    history.pushState({}, "", "/" + path);
    dispatchEvent(new PopStateEvent("popstate"));
  }, slug);
  return page.locator(`[data-win-app="${app}"]`).first();
}

export async function closeApp(page, frame, phone) {
  const close = phone ? page.locator(".mab-close") : frame.locator(".win-close");
  await close.first().evaluate((button) => button.click());
  await frame.waitFor({ state: "detached" });
}

// Exercise the actual demo preferences. Reopening the page would discard them.
export async function selectPreset(page, phone, mode, reset = false) {
  const frame = await navigateToApp(page, "settings");
  await frame.locator('[data-settings-state="ready"]').waitFor();
  const group = frame.getByRole("radiogroup", { name: "Theme mode" });
  if (!(await group.isVisible())) await frame.locator('[data-settings-section="appearance"]').first().click();
  const active = frame.locator(`[data-preset-name="${preset}"][aria-pressed="true"]`);
  if (reset) {
    await frame.getByRole("button", { name: "Reset to Stock" }).click();
    await page.locator("style#os-theme-preset").waitFor({ state: "detached" });
    await active.waitFor({ state: "detached" });
  } else {
    await group.getByRole("radio", { name: mode === "dark" ? "Dark" : "Light" }).click();
    await page.locator(`html[data-theme="${mode}"]`).waitFor({ state: "attached" });
    await frame.locator(`[data-preset-name="${preset}"]`).click();
    await active.waitFor();
    await page.locator("style#os-theme-preset").waitFor({ state: "attached" });
  }
  await closeApp(page, frame, phone);
}

export async function inspectTheme(body, app, mode) {
  // Only include the host of an embedded app. Never traverse the iframe document.
  const host = runtimeApps.has(app);
  return body.evaluate((element, { host, mode }) => {
    const feature = host ? element : Array.from(element.children).find(child =>
      !child.matches(".lazy-progress, .slice-loading, iframe") && child.getClientRects().length);
    const workspace = element.closest(".workspace");
    const shell = workspace.dataset.chrome;
    const issues = [];
    if (!feature) issues.push("feature root");
    if (document.documentElement.dataset.theme !== mode || !document.getElementById("os-theme-preset")) issues.push("preset");
    const style = getComputedStyle(feature ?? element);
    const frame = getComputedStyle(element);
    const token = (name, target = style) => target.getPropertyValue("--" + name).trim();
    const shared = ["feature-type", "feature-gap", "feature-panel-radius", "ui-control-height",
      "command-bg", "feature-rule", "shell-font", "compact-body", "focus-width", "shell-dur",
      ...(shell === "ios" ? ["touch-body", "touch-line", "touch-group-radius", "touch-large-title"]
        : ["command-menu-height", "command-menu-icon", "command-menu-gap"])];
    for (const name of shared) {
      if (!token(name) || token(name) !== token(name, frame)) issues.push(name);
    }
    const aliases = { bg: "panel-solid", card: "panel-solid", elev: "panel-solid", grouped: "surface",
      label: "text", label2: "muted", sep: "border" };
    for (const [name, source] of Object.entries(aliases)) {
      if (!token(name) || token(name) !== token(source, frame)) issues.push(name);
    }
    // Check real rendered chrome and a foreground separately from token availability.
    const expected = document.createElement("span");
    expected.style.color = "var(--label)";
    expected.style.accentColor = "var(--accent)";
    workspace.append(expected);
    const reference = getComputedStyle(expected);
    if (frame.accentColor !== reference.accentColor || frame.accentColor === "auto") issues.push("accent-color");
    if (style.color !== reference.color) issues.push("foreground");
    expected.remove();
    if (matchMedia("(prefers-reduced-motion: reduce)").matches && token("shell-dur") !== "0s") issues.push("motion");
    return {
      mode, host, issues, color: style.color, surface: style.backgroundColor,
      accent: frame.accentColor, font: frame.fontSize, padding: frame.scrollPaddingBlockStart,
      tokens: Object.fromEntries([...shared, ...Object.keys(aliases)].map(name => [name, token(name)])),
    };
  }, { host, mode });
}
