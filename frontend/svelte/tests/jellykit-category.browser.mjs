import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";
import { startFixture } from "./window-shell-files-windows-fixtures.mjs";

const SHOT_DIR = path.resolve(process.cwd(), "../../.mso/jellykit-evidence/screenshots");
const LIVE_NET = process.env.JELLYKIT_LIVE_NET === "1";
const SAVE_SHOTS = process.env.JELLYKIT_SAVE_SHOTS === "1" || LIVE_NET;
if (SAVE_SHOTS) mkdirSync(SHOT_DIR, { recursive: true });

const fixture = await startFixture();

async function openPage(shell, viewport, colorScheme) {
  const page = await fixture.browser.newPage({ viewport, reducedMotion: "reduce", serviceWorkers: "block", colorScheme });
  const errors = [];
  const jellykitReqs = [];
  const artcraftReqs = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (req) => {
    const url = req.url();
    if (url.includes("jellykit.site")) jellykitReqs.push(url);
    if (url.includes("/api/v1/artcraft")) artcraftReqs.push(url);
  });
  await page.addInitScript((override) => {
    localStorage.setItem("mso:onboarding:v1", "done");
    localStorage.setItem("sv:shell", JSON.stringify({ desktop: "macos", mobile: "ios", override }));
  }, shell);
  return { page, errors, jellykitReqs, artcraftReqs };
}

async function openViaPalette(page, query, optionText) {
  await page.keyboard.press("Control+k");
  const input = page.locator("#shell-command-input");
  await input.waitFor({ timeout: 10000 });
  await input.fill(query);
  await page.locator("#shell-command-listbox button", { hasText: optionText }).first().click();
}

async function assertCreditAndNoAside(root) {
  assert.equal(await root.locator("aside").count(), 0, "catalog must not render any sidebar <aside>");
  const credit = root.locator('[data-jellykit-credit="true"]');
  await credit.waitFor({ timeout: 10000 });
  const text = await credit.innerText();
  assert.ok(text.includes("Jellykit by Abhinav Jha"), `missing credit label: ${text}`);
  assert.ok(!text.includes("X-Frame-Options"), "footer should stay concise without XFO header jargon");
  assert.ok(!text.includes("Snapshot"), "footer should stay concise without snapshot jargon");
  const aboutHref = await credit.locator('a[href="https://jellykit.site/about/"]').getAttribute("rel");
  const devHref = await credit.locator('a[href="https://x.com/AbhinavXJ"]').getAttribute("rel");
  assert.equal(aboutHref, "noopener noreferrer");
  assert.equal(devHref, "noopener noreferrer");
}

try {
  // 1. Desktop macOS Light: concurrent PDF + Images windows, isolated search, keyboard, empty state, unique IDs
  {
    const { page, errors, jellykitReqs, artcraftReqs } = await openPage("macos", { width: 1280, height: 800 }, "light");
    await page.goto(`${fixture.base}/jellykit-pdf`);
    const pdfRoot = page.locator('[data-jellykit-app="jellykit-pdf"]');
    await pdfRoot.waitFor({ timeout: 20000 });
    await assertCreditAndNoAside(pdfRoot);
    assert.equal(await pdfRoot.locator('[data-jellykit-tool="pdf-merge"]').count(), 1);
    assert.equal(await pdfRoot.locator('[data-jellykit-tool="image-compress"]').count(), 0);

    await openViaPalette(page, "Image Tools", "Open Image Tools");
    const imgRoot = page.locator('[data-jellykit-app="jellykit-images"]');
    await imgRoot.waitFor({ timeout: 15000 });
    await assertCreditAndNoAside(imgRoot);
    assert.equal(await imgRoot.locator('[data-jellykit-tool="image-compress"]').count(), 1);
    assert.equal(await imgRoot.locator('[data-jellykit-tool="pdf-merge"]').count(), 0);

    // Tile both concurrent windows side-by-side via real desktop context menu
    await page.mouse.click(20, 120, { button: "right" });
    await page.getByRole("menuitem", { name: "Tile Windows" }).click();
    await page.waitForTimeout(200);

    // Zero duplicate input/label IDs across concurrent windows
    const dupIds = await page.evaluate(() => {
      const ids = [...document.querySelectorAll("[id]")].map((el) => el.id);
      return ids.filter((id, i) => ids.indexOf(id) !== i);
    });
    assert.deepEqual(dupIds, [], `duplicate DOM ids found: ${dupIds.join(", ")}`);

    // Independent search in PDF does not filter Images; empty state + clear + keyboard work
    const pdfSearch = pdfRoot.locator('input[type="search"]');
    await pdfSearch.fill("zzzz-no-match");
    await pdfRoot.locator('[data-jellykit-empty="search"]').waitFor({ timeout: 5000 });
    await pdfRoot.getByRole("button", { name: "Clear search" }).click();
    await pdfSearch.fill("pdf-merge");
    assert.equal(await pdfRoot.locator("[data-jellykit-tool]").count(), 1);
    assert.equal(await imgRoot.locator("[data-jellykit-tool]").count(), 101);
    await pdfSearch.press("ArrowDown");
    await pdfRoot.locator('[data-jellykit-selected="pdf-merge"]').waitFor({ timeout: 5000 });

    const openLink = pdfRoot.locator('[data-jellykit-open="pdf-merge"]');
    assert.equal(await openLink.getAttribute("href"), "https://jellykit.site/tools/pdf-merge/");
    assert.equal(await openLink.getAttribute("target"), "_blank");
    assert.equal(await openLink.getAttribute("rel"), "noopener noreferrer");
    assert.equal(await openLink.getAttribute("referrerpolicy"), "no-referrer");
    assert.deepEqual(jellykitReqs, [], "must not fetch jellykit.site before click");
    assert.deepEqual(artcraftReqs, [], "must not call ArtCraft endpoints");

    if (SAVE_SHOTS) {
      await page.screenshot({ path: path.join(SHOT_DIR, "desktop-macos-light-concurrent.png") });
    }

    if (LIVE_NET) {
      const [popup] = await Promise.all([page.waitForEvent("popup", { timeout: 15000 }), openLink.click()]);
      await popup.waitForLoadState("domcontentloaded", { timeout: 15000 });
      assert.equal(popup.url(), "https://jellykit.site/tools/pdf-merge/");
      await popup.close();
    }
    assert.deepEqual(errors, []);
    await page.close();
  }

  // 2. Desktop macOS Dark: Video & Audio separate, Developer scrollable, Hub + Career empty state
  {
    const { page, errors, jellykitReqs } = await openPage("macos", { width: 1280, height: 800 }, "dark");
    await page.goto(`${fixture.base}/jellykit-video`);
    const vidRoot = page.locator('[data-jellykit-app="jellykit-video"]');
    await vidRoot.waitFor({ timeout: 20000 });
    await assertCreditAndNoAside(vidRoot);
    assert.equal(await vidRoot.locator('[data-jellykit-tool="video-trim"]').count(), 1);
    assert.equal(await vidRoot.locator('[data-jellykit-tool="audio-trimmer"]').count(), 0);
    assert.equal(await vidRoot.locator('[data-jellykit-official-link="true"]').getAttribute("href"), "https://jellykit.site/media/");

    await openViaPalette(page, "Audio Tools", "Open Audio Tools");
    const audRoot = page.locator('[data-jellykit-app="jellykit-audio"]');
    await audRoot.waitFor({ timeout: 15000 });
    await assertCreditAndNoAside(audRoot);
    assert.equal(await audRoot.locator('[data-jellykit-tool="audio-trimmer"]').count(), 1);
    assert.equal(await audRoot.locator('[data-jellykit-tool="video-trim"]').count(), 0);
    assert.equal(await audRoot.locator('[data-jellykit-official-link="true"]').getAttribute("href"), "https://jellykit.site/media/");

    await openViaPalette(page, "Developer Tools", "Open Developer Tools");
    const devRoot = page.locator('[data-jellykit-app="jellykit-developer"]');
    await devRoot.waitFor({ timeout: 15000 });
    await assertCreditAndNoAside(devRoot);
    assert.equal(await devRoot.locator('[data-jellykit-tool="json-formatter"]').count(), 1);
    assert.equal(await devRoot.locator('[data-jellykit-official-link="true"]').getAttribute("href"), "https://jellykit.site/developer/");

    // Verify Developer window body scrolls cleanly
    const scrollable = await devRoot.evaluate((el) => {
      const body = el.closest(".win-body");
      return Boolean(body && body.scrollHeight > body.clientHeight);
    });
    assert.equal(scrollable, true, "Developer window should scroll cleanly");

    if (SAVE_SHOTS) {
      await page.screenshot({ path: path.join(SHOT_DIR, "desktop-macos-dark-developer.png") });
    }

    // Verify Hub reaches Career (0 tools honest empty state, no sponsor treated as tool)
    await openViaPalette(page, "Jellykit: Career", "Jellykit: Career Tools");
    const careerRoot = page.locator('[data-jellykit-view="career"]');
    await careerRoot.waitFor({ timeout: 15000 });
    await careerRoot.locator('[data-jellykit-empty="category"]').waitFor({ timeout: 5000 });
    assert.equal(await careerRoot.locator("[data-jellykit-tool]").count(), 0);
    await assertCreditAndNoAside(careerRoot);

    assert.deepEqual(jellykitReqs, []);
    assert.deepEqual(errors, []);
    await page.close();
  }

  // 3. Mobile 390x844 (iOS Light & Dark): zero horizontal overflow, >=44px touch targets, credit visible
  for (const [scheme, route, shot] of [
    ["light", "/jellykit-pdf", "mobile-ios-light-pdf.png"],
    ["dark", "/jellykit-developer", "mobile-ios-dark-developer.png"],
  ]) {
    const { page, errors, jellykitReqs } = await openPage("ios", { width: 390, height: 844 }, scheme);
    await page.goto(`${fixture.base}${route}`);
    const root = page.locator(".jk-root").first();
    await root.waitFor({ timeout: 20000 });
    await assertCreditAndNoAside(root);
    const metrics = await page.evaluate(() => {
      const openBtn = document.querySelector(".jk-open-link");
      return {
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        touchHeight: openBtn ? openBtn.getBoundingClientRect().height : 0,
      };
    });
    assert.ok(metrics.overflow <= 2, `mobile overflow ${metrics.overflow}px on ${route}`);
    assert.ok(metrics.touchHeight >= 44, `mobile touch target too small: ${metrics.touchHeight}px`);
    if (SAVE_SHOTS) await page.screenshot({ path: path.join(SHOT_DIR, shot) });
    assert.deepEqual(jellykitReqs, []);
    assert.deepEqual(errors, []);
    await page.close();
  }

  // 4. Optional live local-origin iframe XFO refusal proof
  if (LIVE_NET) {
    const probeSrv = createServer((_, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end('<!doctype html><iframe src="https://jellykit.site/tools/pdf-merge/" width="600" height="400"></iframe>');
    });
    probeSrv.listen(0, "127.0.0.1");
    await once(probeSrv, "listening");
    const page = await fixture.browser.newPage();
    const blocked = [];
    page.on("requestfailed", (r) => blocked.push(`${r.url()}::${r.failure()?.errorText}`));
    try {
      await page.goto(`http://127.0.0.1:${probeSrv.address().port}/`, { waitUntil: "networkidle" });
      assert.ok(blocked.some((e) => e.includes("ERR_BLOCKED_BY_RESPONSE")), `expected XFO block, got ${blocked}`);
    } finally {
      await page.close();
      probeSrv.close();
    }
  }

  console.log("JELLYKIT_CATEGORY_BROWSER_E2E_OK");
} finally {
  await fixture.stop();
}
