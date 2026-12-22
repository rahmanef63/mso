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
    await page.locator(".app-dock").getByLabel("Open Settings").first().click();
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
