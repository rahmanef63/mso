// Run inside frontend/svelte after a production build. The preview has no API proxy.
import assert from "node:assert/strict";
import { chooseShell } from "./_shell-actions.mjs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { preview } from "vite";
import { closeApp, inspectTheme, navigateToApp, selectPreset } from "./workspace-theme.mjs";
import { DOCK_APPS } from "../src/lib/shell/shell-registry.ts";
import { launchChromium } from "./_browser-launch.mjs";
import { freeLoopbackPort } from "./window-shell-fixtures.mjs";

const dir = await mkdtemp(join(tmpdir(), "mso-workspace-review-"));
// Resolve through the declared root dependency. The default capture also works
// in a standalone frontend checkout without the root accessibility packages.
const require = createRequire(import.meta.url);
const axePath = process.argv.includes("--axe")
  ? createRequire(require.resolve("@axe-core/playwright")).resolve("axe-core/axe.min.js")
  : undefined;
const compact = process.argv.includes("--compact");
const apple = process.argv.includes("--apple");
assert.ok(!(compact && apple), "Use either --compact or --apple to select the viewport sizes");
const theme = process.argv.find(arg => arg.startsWith("--theme="))?.split("=")[1];
if (theme !== undefined) assert.ok(apple && ["light", "dark"].includes(theme), "Use --apple with --theme=light or --theme=dark");
const appleViewports = {
  macos: { width: 1512, height: 982 },
  ipad: { width: 1210, height: 834 },
  ios: { width: 402, height: 874 },
};
const profiles = apple ? Object.keys(appleViewports) : ["macos", "ios", "android", "windows", "dashboard"];
const results = [];
const failures = [];
const host = "127.0.0.1";
const port = await freeLoopbackPort();
const origin = `http://${host}:${port}`;
const server = await preview({
  configFile: false,
  build: { outDir: "build" },
  preview: { host, port, strictPort: true, open: false },
});
let browser;
console.log(dir);
try {
  browser = await launchChromium();
  async function review(profile) {
    const shell = profile === "ipad" ? "ios" : profile;
    const phone = shell === "ios" || shell === "android";
    const viewport = compact
      ? (phone ? { width: 320, height: 640 } : { width: 1024, height: 768 })
      : (phone ? { width: 390, height: 844 } : { width: 1366, height: 850 });
    const page = await browser.newPage({
      viewport: apple ? appleViewports[profile] : viewport,
      hasTouch: phone,
      reducedMotion: "reduce", serviceWorkers: "block",
      colorScheme: theme ?? ((shell === "android" || shell === "windows") !== compact ? "dark" : "light"),
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin || url.pathname.startsWith("/api/")) return route.abort();
      return route.continue();
    });
    await page.goto(origin + "/?demo=1");
    await page.locator('.workspace[data-build-mode="demo"] [data-app-icon="files"]').first().waitFor();
    await chooseShell(page, shell, { force: true });
    if (profile === "ipad") await page.locator('.ios-shell[data-device-form="ipad"]').waitFor();
    if (axePath) await page.addScriptTag({ path: axePath });
    if (theme) await selectPreset(page, phone, theme);
    for (const { app } of DOCK_APPS) {
      const frame = await navigateToApp(page, app);
      const body = frame.locator(".win-body");
      await body.locator(":scope > :not(.lazy-progress):not(.slice-loading)").first().waitFor({ state: "attached" });
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      // Allow the offline fixtures to populate tables and the initial canvas.
      await page.waitForTimeout(390);
      const layout = await body.evaluate(inspectWindow);
      if (apple && app === "devices") {
        const [railWidth, rowWidth, rowHeight] = {
          macos: [240, 212, 40],
          ipad: [320, 300, 44],
          ios: [362, 362, 68],
        }[profile];
        const rail = await body.locator(".access-groups").boundingBox();
        const row = await body.locator(".access-row").first().boundingBox();
        assert.deepEqual([rail?.width, row?.width, row?.height], [railWidth, rowWidth, rowHeight], profile);
        assert.equal(await body.locator(".access-layout.split").count(), profile === "ios" ? 0 : 1);
      }
      const unnamedButtons = await body.getByRole("button", { name: "", exact: true }).evaluateAll(
        (buttons) => buttons.filter(b => b.getClientRects().length).map(b => b.outerHTML.slice(0, 100)),
      );
      await page.screenshot({ path: join(dir, `${profile}-${app}.jpg`), quality: 78 });
      const axe = axePath ? await frame.evaluate(inspectAccessibility) : undefined;
      const palette = theme ? await inspectTheme(body, app, theme) : undefined;
      const result = { platform: profile, palette, shell, app, viewport: page.viewportSize(), ...layout, unnamedButtons, errors: errors.splice(0), axe };
      results.push(result);
      if (palette?.issues.length || layout.bodyOverflow || layout.pageOverflow || !layout.visible || result.errors.length
          || layout.workspace !== shell || layout.frame !== shell || unnamedButtons.length
          || axe?.issues.length || layout.clipped.length || layout.compactTargets.length || layout.splitWords.length) failures.push(result);
      await closeApp(page, frame, phone);
    }
    if (theme) await selectPreset(page, phone, theme, true);
    assert.deepEqual(errors, []);
    await page.close();
    console.log(profile, DOCK_APPS.length, "apps captured");
  }
  for (let i = 0; i < profiles.length; i += 3) {
    await Promise.all(profiles.slice(i, i + 3).map(review));
  }
  await writeFile(join(dir, "review.json"), JSON.stringify(results, null, 2));
  assert.equal(results.length, profiles.length * DOCK_APPS.length);
  assert.deepEqual(failures, []);
} finally {
  await browser?.close();
  await server.close();
}

// Measure the rendered profile on every navigation. Opening a preferences panel
// used to silently change it halfway through a successful capture run.
function inspectWindow(el) {
  const clipped = [];
  const compactTargets = [];
  // A grid can "fit" by splitting short labels into several pieces.
  // Measure text fragments separately from scroll dimensions. Exclude codes,
  // paths and deliberate multi-word wrapping from this regression check.
  const splitWords = [];
  const range = document.createRange();
  for (const label of el.querySelectorAll("dt, dd, button, label, summary, th, td, strong, small")) {
    if (label.childElementCount || label.clientWidth < 3 || !label.checkVisibility({ visibilityProperty: true })) continue;
    const text = label.innerText.trim();
    if (!/^[a-z]{4,16}$/i.test(text)) continue;
    range.selectNodeContents(label);
    const lines = new Set(Array.from(range.getClientRects(), rect => Math.round(rect.top)));
    if (lines.size > 1) splitWords.push(text);
  }
  for (const control of el.querySelectorAll('button, select, input, [role="button"]')) {
    const bounds = control.getBoundingClientRect();
    if (bounds.width <= 1 || bounds.height <= 1 || !control.checkVisibility({ visibilityProperty: true })) continue;
    const label = control.getAttribute("aria-label") || control.title || control.innerText || control.tagName;
    const style = getComputedStyle(control);
    // Intentionally ellipsized names are checked by visual review.
    if (control.tagName === "BUTTON" && style.textOverflow !== "ellipsis" &&
        (control.scrollHeight > control.clientHeight + 2 || control.scrollWidth > control.clientWidth + 2)) {
      clipped.push(label.slice(0, 70));
    }
    const target = el.closest(".win-frame").dataset.chrome === "android" ? 48 : 44;
    const labelHit = Array.from(control.labels ?? []).some((label) => {
      const hit = label.getBoundingClientRect();
      return Math.min(hit.width, hit.height) >= target - 0.5;
    });
    if (navigator.maxTouchPoints && !labelHit && Math.min(bounds.width, bounds.height) < target - 0.5) {
      compactTargets.push([label.slice(0, 45), Math.round(bounds.width), Math.round(bounds.height)]);
    }
  }
  return {
    workspace: el.closest(".workspace")?.dataset.chrome,
    frame: el.closest(".win-frame")?.dataset.chrome,
    bodyOverflow: el.scrollWidth - el.clientWidth,
    pageOverflow: document.documentElement.scrollWidth - innerWidth,
    visible: el.clientWidth > 0 && el.clientHeight > 0 && Boolean(el.innerText.trim()),
    clipped, compactTargets, splitWords,
  };
}

// Keep manual checks separate. No automatic scan proves WCAG conformance.
async function inspectAccessibility(frame) {
  const report = await window.axe.run(frame, {
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
    resultTypes: ["violations", "incomplete"],
  });
  return {
    version: report.testEngine.version,
    passed: report.passes.length,
    manual: report.incomplete.map(rule => rule.id),
    issues: report.violations.map(rule => ({
      id: rule.id, impact: rule.impact, targets: rule.nodes.map(node => node.target),
    })),
  };
}
