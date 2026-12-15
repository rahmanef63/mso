import assert from "node:assert/strict";

const apps = ["docs", "clipboard", "inspector", "settings", "devices", "processes"];

async function minimizeSix(page) {
  for (const app of apps) {
    await page.evaluate((slug) => {
      history.pushState({}, "", "/" + slug);
      dispatchEvent(new PopStateEvent("popstate"));
    }, app);
    const frame = page.locator('.win-frame[data-win-app="' + app + '"]');
    await frame.locator('button[aria-label^="Minimize "]').click();
    await frame.waitFor({ state: "hidden" });
  }
}

async function checkTaskbar(page) {
  await page.waitForFunction(() => {
    const main = document.querySelector('.workspace[data-chrome="windows"] .tb-main')?.getBoundingClientRect();
    const tray = document.querySelector(".tb-tray")?.getBoundingClientRect();
    if (!main || !tray) return false;
    return Math.abs(main.x + main.width / 2 - innerWidth / 2) < 1
      && main.right < tray.left && Math.abs(tray.y - main.y) < 1 && tray.right <= innerWidth;
  }, undefined, { timeout: 5000 });
  assert.equal(await page.locator(".tb-apps").innerText(), "");
}

export async function runLauncherChecks({ check, openSeededPage }) {
  await check("Desktop windows fit the resized work area without losing their original bounds", async () => {
    const page = await openSeededPage({ path: "/files" });
    try {
      await page.emulateMedia({ reducedMotion: "reduce" });
      const frame = page.locator('.win-frame[data-win-app="files"]');
      await frame.waitFor();
      await page.waitForFunction(() => !document.querySelector(".win-frame").getAnimations().length);
      const original = await frame.boundingBox();
      await page.setViewportSize({ width: 820, height: 540 });
      await page.waitForFunction(() => {
        const stage = document.querySelector(".os-desktop-stage").getBoundingClientRect();
        const win = document.querySelector(".win-frame").getBoundingClientRect();
        return win.x >= stage.x && win.y >= stage.y && win.right <= stage.right + 1 && win.bottom <= stage.bottom + 1;
      });
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.waitForFunction((bounds) => {
        const rect = document.querySelector(".win-frame").getBoundingClientRect();
        return Object.keys(bounds).every(key => Math.abs(rect[key] - bounds[key]) < 1);
      }, original);
    } finally {
      await page.close();
    }
  });

  await check("Dock fits six previews before Trash and restores a window from its compact stack", async () => {
    const page = await openSeededPage();
    try {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width: 1366, height: 850 });
      await minimizeSix(page);
      const dock = page.locator('.workspace[data-chrome="macos"] .macos-dock');
      const previews = dock.locator('button[aria-label^="Restore "]');
      assert.equal(await previews.count(), apps.length);
      assert.deepEqual(await previews.allInnerTexts(), apps.map(() => ""));
      assert.equal(await dock.locator(".dock-slot:last-child button").getAttribute("aria-label"), "Trash");
      assert.ok(await dock.evaluate(node => node.scrollWidth <= node.clientWidth + 1));

      await page.setViewportSize({ width: 820, height: 800 });
      const stack = dock.getByRole("button", { name: "6 minimized windows" });
      await stack.press("Enter");
      const popup = dock.getByRole("dialog", { name: "Minimized windows" });
      await popup.waitFor();
      assert.equal(await popup.getByRole("button", { name: /^Restore / }).count(), apps.length);
      await page.waitForFunction(() => {
        const rect = document.querySelector(".dock-window-stack")?.getBoundingClientRect();
        return rect && rect.x >= 0 && rect.right <= innerWidth;
      });
      await page.keyboard.press("Escape");
      await popup.waitFor({ state: "hidden" });
      assert.ok(await stack.evaluate(node => document.activeElement === node));
      await stack.press("Enter");
      await popup.getByRole("button", { name: "Restore Clipboard" }).press("Enter");
      await page.locator('.win-frame[data-win-app="clipboard"]').waitFor();
      await dock.getByRole("button", { name: "5 minimized windows" }).waitFor();
    } finally {
      await page.close();
    }
  });

  await check("Windows centers apps, restores a window, and searches beyond pinned apps with the keyboard", async () => {
    const page = await openSeededPage({ desktop: "windows" });
    try {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width: 1440, height: 900 });
      await minimizeSix(page);
      await checkTaskbar(page);
      await page.locator(".tb-apps").getByRole("button", { name: "Restore Clipboard" }).press("Enter");
      await page.locator('.win-frame[data-win-app="clipboard"]').waitFor();
      await page.setViewportSize({ width: 820, height: 800 });
      await checkTaskbar(page);

      const more = page.locator(".tb-apps").getByRole("button", { name: "More apps" });
      await more.press("Enter");
      await page.locator(".tb-overflow").waitFor();
      await page.keyboard.press("Escape");
      assert.ok(await more.evaluate(node => document.activeElement === node));

      const start = page.getByRole("button", { name: "Start", exact: true });
      await start.press("Enter");
      const dialog = page.getByRole("dialog", { name: "Start menu" });
      const search = dialog.getByRole("searchbox");
      await search.waitFor();
      assert.ok(await search.evaluate(node => document.activeElement === node));
      const pinned = await dialog.getByRole("group", { name: "Pinned apps" }).getByRole("button").count();
      await dialog.getByRole("button", { name: "All apps" }).click();
      assert.ok(await dialog.getByRole("group", { name: "All apps" }).getByRole("button").count() > pinned);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.ok(await start.evaluate(node => document.activeElement === node));

      await start.press("Enter");
      await search.fill("zzzz-unmatched");
      await dialog.getByText("No matching apps").waitFor();
      await dialog.getByRole("button", { name: "Clear search" }).click();
      await search.fill("Docs");
      await page.keyboard.press("Enter");
      await dialog.waitFor({ state: "hidden" });
      await page.locator('.win-frame[data-win-app="docs"]').waitFor();
    } finally {
      await page.close();
    }
  });

  await check("Grouped taskbar previews identify same-titled windows and restore the selected ID", async () => {
    const page = await openSeededPage({ desktop: "windows" });
    try {
      await page.emulateMedia({ reducedMotion: "reduce" });
      const ids = [];
      for (let index = 0; index < 3; index++) {
        await page.getByRole("button", { name: "Start", exact: true }).click();
        await page.getByRole("dialog", { name: "Start menu" }).getByRole("button", { name: "Files", exact: true }).click();
        const frame = page.locator('.win-frame[data-win-app="files"]:visible');
        ids.push(await frame.getAttribute("data-win-id"));
        await frame.locator('button[aria-label^="Minimize "]').click();
        await frame.waitFor({ state: "hidden" });
      }
      assert.equal(new Set(ids).size, 3);
      await page.getByRole("button", { name: "Show Files windows, 3 windows" }).press("Enter");
      const popup = page.getByRole("group", { name: "Files windows" });
      await popup.getByRole("button", { name: "Files (2) Minimized" }).press("Enter");
      await popup.waitFor({ state: "hidden" });
      assert.equal(await page.locator('.win-frame[data-win-app="files"]:visible').getAttribute("data-win-id"), ids[1]);
    } finally {
      await page.close();
    }
  });
}
