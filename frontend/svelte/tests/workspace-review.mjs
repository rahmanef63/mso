// Run inside frontend/svelte after a production build. The preview has no API proxy.
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { preview } from "vite";
import { APP_SLUGS, DOCK_APPS } from "../src/lib/shell/shell-registry.ts";
import { launchChromium } from "./_browser-launch.mjs";
import { freeLoopbackPort } from "./window-shell-fixtures.mjs";

const dir = await mkdtemp(join(tmpdir(), "mso-workspace-review-"));
const profiles = ["macos", "ios", "android", "windows", "dashboard"];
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
  for (const shell of profiles) {
    const phone = shell === "ios" || shell === "android";
    const page = await browser.newPage({
      viewport: phone ? { width: 390, height: 844 } : { width: 1366, height: 850 },
      reducedMotion: "reduce", serviceWorkers: "block",
      colorScheme: shell === "android" || shell === "windows" ? "dark" : "light",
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
    await page.locator('select[aria-label="Shell chrome"]').first().selectOption(shell, { force: true });
    await page.locator(`.workspace[data-chrome="${shell}"]`).waitFor();
    for (const { app } of DOCK_APPS) {
      const slug = APP_SLUGS[app];
      assert.ok(slug, `Missing deep link for ${app}`);
      await page.evaluate((path) => {
        history.pushState({}, "", "/" + path);
        dispatchEvent(new PopStateEvent("popstate"));
      }, slug);
      const frame = page.locator(`[data-win-app="${app}"]`).first();
      const body = frame.locator(".win-body");
      await body.locator(":scope > :not(.lazy-progress):not(.slice-loading)").first().waitFor({ state: "attached" });
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      // Allow the offline fixtures to populate tables and the initial canvas.
      await page.waitForTimeout(390);
      const layout = await body.evaluate((el) => ({
        bodyOverflow: el.scrollWidth - el.clientWidth,
        pageOverflow: document.documentElement.scrollWidth - innerWidth,
        visible: el.clientWidth > 0 && el.clientHeight > 0 && Boolean(el.innerText.trim()),
      }));
      await page.screenshot({ path: join(dir, `${shell}-${app}.jpg`), quality: 70 });
      const result = { shell, app, ...layout, errors: errors.splice(0) };
      results.push(result);
      if (layout.bodyOverflow || layout.pageOverflow || !layout.visible || result.errors.length) failures.push(result);
      const close = phone ? page.locator(".mab-close") : frame.locator(".win-close");
      await close.first().evaluate((button) => button.click());
      await frame.waitFor({ state: "detached" });
    }
    assert.deepEqual(errors, []);
    await page.close();
    console.log(shell, DOCK_APPS.length, "apps captured");
  }
  await writeFile(join(dir, "review.json"), JSON.stringify(results, null, 2));
  assert.equal(results.length, profiles.length * DOCK_APPS.length);
  assert.deepEqual(failures, []);
} finally {
  await browser?.close();
  await server.close();
}
