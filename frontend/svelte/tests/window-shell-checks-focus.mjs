// Keyboard focus and history checks for the desktop shell.
import assert from "node:assert/strict";

const focusedLabel = (page) => page.evaluate(() => {
  const node = document.activeElement;
  return node?.getAttribute("aria-label") ?? node?.tagName ?? "";
});

async function assertModal(page, { trigger, open, dialog }) {
  await trigger.focus();
  const before = await focusedLabel(page);
  await open();
  const surface = page.locator(dialog).first();
  await surface.waitFor({ timeout: 10_000 });
  await page.waitForFunction((sel) => document.querySelector(sel)?.contains(document.activeElement), dialog);
  for (const key of ["Shift+Tab", "Tab", ...Array(60).fill("Tab")]) {
    await page.keyboard.press(key);
    assert.ok(
      await page.evaluate((sel) => document.querySelector(sel)?.contains(document.activeElement), dialog),
      `${dialog}: ${key} left the dialog for ${await focusedLabel(page)}`,
    );
  }
  await page.keyboard.press("Escape");
  await surface.waitFor({ state: "detached" });
  assert.equal(await focusedLabel(page), before, `${dialog}: focus did not return to its opener`);
}

export async function runFocusChecks({ check, openSeededPage }) {
  for (const desktop of ["macos", "windows"]) {
    await check(`${desktop}: small windows keep all snap choices reachable by pointer and keyboard`, async () => {
      const page = await openSeededPage({ desktop, path: "/files" });
      try {
        const frame = page.locator('.win-frame[data-win-app="files"]');
        await frame.locator(".files-shell").waitFor();
        await frame.evaluate(async (el) => Promise.all(el.getAnimations().map((a) => a.finished)));
        const handle = frame.locator('[data-resize-dir="se"]');
        await handle.hover();
        await page.mouse.down();
        const { x, y } = await frame.boundingBox();
        await page.mouse.move(x + 210, y + 155, { steps: 5 });
        await page.mouse.up();
        await page.waitForFunction(() => {
          const el = document.querySelector(".win-frame");
          return el.offsetWidth === 240 && el.offsetHeight === 180;
        }, null, { timeout: 5000 });
        await page.emulateMedia({ colorScheme: "dark" });
        await page.evaluate(() => { document.documentElement.style.fontSize = "120%"; });
        if (desktop === "macos") {
          const bg = await frame.locator(".win-bar").evaluate((el) => getComputedStyle(el).backgroundColor);
          assert.match(bg, /^rgb\(/, "the Files toolbar and title must share an opaque surface");
        } else {
          const titleFits = await frame.locator(".win-title").evaluate((el) => el.scrollWidth <= el.clientWidth);
          assert.ok(titleFits, "the title must fit beside the window controls");
        }
        const button = frame.locator(".win-btn-max");
        await button.hover();
        const menu = frame.locator(".snap-popover");
        await menu.waitFor();
        const caption = await button.boundingBox();
        const panel = await menu.boundingBox();
        assert.ok(Math.abs(caption.y + caption.height - panel.y) < 1, "pointer gap before snap menu");
        const hits = await menu.locator("[data-snap-option]").evaluateAll((buttons) => buttons.map((el) => {
          const r = el.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return el.contains(hit) && r.left >= 0 && r.right <= innerWidth;
        }));
        assert.equal(hits.length, 7);
        assert.ok(hits.every(Boolean), JSON.stringify(hits));
        await page.keyboard.press("Escape");
        await menu.waitFor({ state: "detached" });
        await button.focus();
        await page.keyboard.press("ArrowDown");
        const active = () => page.evaluate(() => document.activeElement?.dataset.snapOption);
        assert.equal(await active(), "left");
        await page.keyboard.press("End");
        assert.equal(await active(), "br");
        await page.keyboard.press("Escape");
        assert.ok(await button.evaluate((el) => document.activeElement === el));
        await page.keyboard.press("ArrowUp");
        assert.equal(await active(), "br");
        await page.keyboard.press("Enter");
        await menu.waitFor({ state: "detached" });
        const snapped = await frame.boundingBox();
        assert.ok(snapped.x > 600 && snapped.y > 330 && snapped.width > 600);
      } finally {
        await page.close();
      }
    });
  }

  await check("modal surfaces keep Tab inside and return focus on Escape", async () => {
    const page = await openSeededPage();
    const dock = page.locator(".app-dock button");
    const files = dock.and(page.getByLabel("Open Files")).first();
    const enter = () => page.keyboard.press("Enter");
    await assertModal(page, { trigger: files, open: () => page.keyboard.press("Control+k"), dialog: ".palette-dialog" });
    await assertModal(page, { trigger: files, open: () => page.keyboard.press("?"), dialog: ".shortcut-dialog" });
    await assertModal(page, { trigger: page.locator(".macos-menubar").getByLabel("Controls", { exact: true }), open: enter, dialog: ".cc-dialog" });
    await assertModal(page, { trigger: dock.and(page.getByLabel("Launchpad")).first(), open: enter, dialog: ".lp-layer" });
    await assertModal(page, { trigger: dock.and(page.getByLabel("Mission Control")).first(), open: enter, dialog: ".mc-layer" });
    await page.close();
  });

  await check("closing or minimizing a window moves focus to the next window", async () => {
    const page = await openSeededPage({ path: "/files" });
    await page.locator('[data-win-app="files"]').waitFor();
    await page.locator(".app-dock").getByLabel("Settings").first().click();
    const frame = (app) => page.locator(`[data-win-app="${app}"]`);
    await frame("settings").getByRole("button", { name: "Minimize Settings" }).focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.activeElement?.getAttribute("data-win-app") === "files");
    await frame("files").getByRole("button", { name: "Close Files" }).focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.activeElement?.id === "main-content");
    await page.close();
  });

  await check("opening Files adds one history entry", async () => {
    const page = await openSeededPage();
    const before = await page.evaluate(() => history.length);
    await page.locator(".app-dock").getByLabel("Open Files").first().click();
    await page.waitForURL(/\/files\/home\/fixture$/);
    assert.equal(await page.evaluate(() => history.length), before + 1);
    await page.goBack();
    await page.waitForFunction(() => location.pathname === "/");
    await page.close();
  });
}
