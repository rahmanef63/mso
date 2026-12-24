#!/usr/bin/env node
// Run MSO_DEMO_MODE=1 bun run dev in another terminal, then node scripts/gen-readme-media.mjs.
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import assert from "node:assert/strict";
import sharp from "sharp";
import { launchChromium } from "../frontend/svelte/tests/_browser-launch.mjs";

const out = fileURLToPath(new URL("../docs/media/", import.meta.url));
const base = new URL(process.env.OS_MEDIA_BASE || "http://127.0.0.1:3000");
assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(base.hostname), "Use a loopback demo");
const browser = await launchChromium();
const frames = [];
const delays = [];
const errors = [];
async function demo(width, height, colorScheme = "dark") {
  const page = await browser.newPage({ viewport: { width, height }, colorScheme, reducedMotion: "reduce" });
  page.setDefaultTimeout(15000);
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    return url.origin === base.origin && !url.pathname.startsWith("/api/") ? route.continue() : route.abort();
  });
  await page.goto(new URL("/?demo=1", base).href, { waitUntil: "domcontentloaded" });
  await page.locator('.workspace[data-build-mode="demo"] [data-app-icon="files"]').first().waitFor();
  await page.locator(".demo-banner").waitFor();
  return page;
}

async function snapshot(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.querySelectorAll("[data-app-icon] img")].filter(img => img.offsetWidth).map(img => img.decode()));
  });
  return page.screenshot({ animations: "disabled" });
}

async function openApp(page, app, ready) {
  // Use the same deep-link handler as Back and Forward, retaining the offline session.
  await page.evaluate(id => {
    history.pushState({}, "", "/" + id);
    dispatchEvent(new PopStateEvent("popstate"));
  }, app);
  const win = page.locator(`[data-win-app="${app}"]`).first();
  await win.locator(ready).first().waitFor();
}

async function encode(frames, delay) {
  return sharp(frames, { join: { animated: true } })
    .gif({ delay, loop: 0, effort: 7, dither: 0.35 }).toBuffer();
}

try {
  const page = await demo(1440, 920);
  const frame = async ms => {
    frames.push(await sharp(await snapshot(page)).resize(900).png().toBuffer());
    delays.push(ms);
  };
  const change = async shell => {
    await page.locator('[aria-label="Shell chrome"]').first().selectOption(shell);
    await page.locator(`.workspace[data-chrome="${shell}"] .app-dock`).waitFor();
  };
  await page.locator(".app-dock").waitFor();
  const desktop = await snapshot(page);
  await frame(1500);
  const files = page.locator('.desktop-icon-tile[data-app="files"]');
  await files.hover();
  await frame(350);
  await files.dblclick();
  const projects = page.locator('[data-entry-open="projects"]').first();
  await projects.waitFor();
  await frame(1400);
  await projects.dblclick();
  await page.locator('[data-entry-open="mso-status.md"]').first().waitFor();
  await frame(1400);
  await openApp(page, "assistant", ".assistant-shell textarea");
  await frame(2200);
  await page.locator('[data-win-app="assistant"] .win-close').click();
  await openApp(page, "settings", '[data-settings-section="mcp"]');
  await frame(2000);
  await openApp(page, "integrations", ".int-console");
  await page.getByText("Stripe", { exact: true }).first().waitFor();
  await frame(2000);
  await openApp(page, "workflows", 'text="Host Health Check"');
  await frame(2200);
  for (const app of ["workflows", "integrations", "settings"]) {
    await page.locator(`[data-win-app="${app}"] button[aria-label^="Close "]`).first().click();
  }
  await change("windows");
  await page.locator('[data-entry-open="mso-status.md"]').first().waitFor();
  await frame(1600);
  await page.getByRole("button", { name: "Close Files", exact: true }).click();
  await page.locator("[data-window]").first().waitFor({ state: "detached" });
  await frame(1200);
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await page.getByRole("dialog", { name: "Start menu" }).waitFor();
  await frame(1800);

  const devices = await Promise.all([demo(414, 896, "light"), demo(414, 896, "dark")]);
  for (const [index, shell] of ["ios", "android"].entries()) {
    const mobile = devices[index];
    await mobile.locator('select[aria-label="Shell chrome"]').first().selectOption(shell, { force: true });
    await mobile.locator(`.workspace[data-chrome="${shell}"] [data-app-icon="files"]`).first().waitFor();
  }
  const phones = await Promise.all(devices.map(snapshot));
  const mobileFrames = [];
  const capturePair = async () => {
    const inputs = await Promise.all(devices.map(snapshot));
    const pair = sharp({ create: { width: 844, height: 896, channels: 3, background: "#12141b" } });
    mobileFrames.push(await pair.composite(inputs.map((input, i) => ({ input, left: 430 * i, top: 0 }))).png().toBuffer());
  };
  const both = action => Promise.all(devices.map(action));
  const projectsButton = '[data-entry-open="projects"]';
  await capturePair();
  await both(p => openApp(p, "files", projectsButton));
  await capturePair();
  await both(async p => {
    await p.locator(projectsButton).first().click();
    await p.locator('[data-entry-open="mso-status.md"]').first().waitFor();
  });
  await capturePair();
  await both(p => openApp(p, "settings", '[data-settings-section="mcp"]'));
  await capturePair();
  await both(p => openApp(p, "integrations", ".int-console"));
  await both(p => p.getByText("Stripe", { exact: true }).first().waitFor());
  await capturePair();
  await both(p => openApp(p, "assistant", ".assistant-shell textarea"));
  await capturePair();
  assert.deepEqual(errors, []);
  const gif = await encode(frames, delays);
  const mobileGif = await encode(mobileFrames, [1800, 1800, 1500, 2200, 2300, 2600]);
  await writeFile(path.join(out, "mobile.gif"), mobileGif);
  await sharp({ create: { width: 2324, height: 920, channels: 3, background: "#12141b" } })
    .composite([{ input: desktop, left: 0, top: 0 }, { input: phones[0], left: 1460, top: 12 },
      { input: phones[1], left: 1890, top: 12 }])
    .webp({ quality: 86 }).toFile(path.join(out, "mso-hero.webp"));
  await writeFile(path.join(out, "demo.gif"), gif);
  console.log(`Captured ${frames.length} frames and two phone layouts in offline demo mode`);
} finally {
  await browser.close();
}
