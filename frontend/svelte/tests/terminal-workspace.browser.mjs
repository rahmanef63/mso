// Run in frontend/svelte against a production build. No host sessions are created.
import assert from "node:assert/strict";
import { preview } from "vite";
import { freeLoopbackPort } from "./window-shell-fixtures.mjs";
import { launchChromium } from "./_browser-launch.mjs";

const host = "127.0.0.1";
const port = await freeLoopbackPort();
const origin = `http://${host}:${port}`;
const server = await preview({
  configFile: false, build: { outDir: "build" },
  preview: { host, port, strictPort: true, open: false },
});

async function review(browser, shell, viewport) {
  const phone = viewport.width < 500;
  const page = await browser.newPage({
    viewport, hasTouch: phone, reducedMotion: "reduce", serviceWorkers: "block",
    colorScheme: ["android", "windows"].includes(shell) ? "dark" : "light",
  });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    return url.origin === origin && !url.pathname.startsWith("/api/") ? route.continue() : route.abort();
  });
  await page.goto(origin + "/?demo=1");
  await page.locator('.workspace[data-build-mode="demo"] [data-app-icon="files"]').first().waitFor();
  await page.locator('select[aria-label="Shell chrome"]').first().selectOption(shell, { force: true });
  await page.locator(`.workspace[data-chrome="${shell}"]`).waitFor();
  await page.evaluate(() => {
    history.pushState({}, "", "/terminal");
    dispatchEvent(new PopStateEvent("popstate"));
  });
  const workspace = page.locator('[data-win-app="terminal"] .terminal-shell').first();
  const tabs = workspace.getByRole("tab");
  const current = workspace.getByRole("tab", { selected: true });
  const add = workspace.getByRole("button", { name: "New terminal window" });
  const close = workspace.locator(".tabstrip .tab-x");
  const panel = workspace.getByRole("tabpanel");
  const checkTab = async (label, focus = false) => {
    await current.filter({ hasText: label }).waitFor();
    await panel.locator(".xterm-screen").waitFor();
    assert.equal(await current.getAttribute("aria-controls"), await panel.getAttribute("id"));
    assert.equal((await current.innerText()).trim(), label);
    if (focus) assert.equal(await current.evaluate(el => document.activeElement === el), true, shell + " keyboard focus");
    const active = await current.boundingBox();
    const selected = await close.boundingBox();
    assert.ok(active.x >= 0 && active.x + active.width <= selected.x + 1, shell + " active tab is covered");
    const plus = await add.boundingBox();
    assert.ok(selected.x + selected.width <= plus.x + 1, shell + " active close action is covered");
    assert.ok(plus.x + plus.width <= viewport.width + 1, shell + " new tab is offscreen");
    const output = await panel.locator(".stage").boundingBox();
    assert.ok(output.height > 96 && output.width > 160, shell + " output is unusable");
  };
  await checkTab("Terminal");
  for (let i = 2; i <= 8; i++) {
    await add.click();
    await checkTab("Terminal " + i);
  }
  assert.equal(await tabs.count(), 8);
  assert.ok(await add.isDisabled());
  await current.press("Home");
  await checkTab("Terminal", true);
  await page.keyboard.press("ArrowLeft");
  await checkTab("Terminal 8", true);
  await page.keyboard.press("F2");
  const rename = workspace.getByRole("textbox", { name: "Window name" });
  await rename.fill("Build logs");
  await rename.press("Enter");
  await checkTab("Build logs", true);
  await page.keyboard.press("ArrowRight");
  await checkTab("Terminal", true);
  await page.keyboard.press("End");
  await checkTab("Build logs", true);
  await close.click();
  await add.click();
  await checkTab("Terminal 9");
  for (let i = 0; i < 8; i++) await close.click();
  await checkTab("Terminal 10");
  assert.equal(await tabs.count(), 1);
  assert.deepEqual(errors, []);
  await page.close();
  console.log(shell, "passed");
}

let browser;
try {
  browser = await launchChromium();
  for (const shell of ["android", "ios", "macos", "windows", "dashboard"]) {
    await review(browser, shell, shell === "ios" || shell === "android"
      ? { width: 320, height: 640 } : { width: 1366, height: 850 });
  }
} finally {
  await browser?.close();
  await server.close();
}
