import assert from "node:assert/strict";

async function command(page, name) {
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox").fill(name);
  await palette.getByRole("option").filter({ hasText: name }).first().click();
  await palette.waitFor({ state: "hidden" });
}

export async function runDesktopActionChecks({ check, openSeededPage }) {
  for (const desktop of ["macos", "windows"]) {
    await check("Switch and cancel desktop apps on " + desktop, async () => {
      const page = await openSeededPage({ desktop });
      try {
        await command(page, "Open Files");
        await command(page, "Open Settings");
        const dialog = page.getByRole("dialog", { name: "Switch apps" });
        await command(page, "Switch apps");
        await dialog.waitFor();
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        assert.match(page.url(), /settings/);
        await page.keyboard.down("Control");
        await page.keyboard.press("Backquote");
        await dialog.waitFor();
        assert.equal(await dialog.locator("button:focus").getAttribute("title"), "Files");
        await page.keyboard.up("Control");
        await dialog.waitFor({ state: "hidden" });
        await page.waitForURL(/files/);
      } finally { await page.close(); }
    });
  }
  await check("Desktop clock opens session history and connection status", async () => {
    const page = await openSeededPage({});
    try {
      const clock = page.getByRole("button", { name: "Notification Center" });
      const label = await clock.getAttribute("aria-label");
      assert.ok(label.replace(/\s+/g, " ").includes((await clock.innerText()).replace(/\s+/g, " ")));
      await clock.click();
      const panel = page.getByRole("dialog", { name: "Notifications" });
      await panel.locator('[data-status="verified"]').waitFor();
      await page.keyboard.press("Escape");
      await panel.waitFor({ state: "hidden" });
      await command(page, "Notification Center");
      await panel.waitFor();
    } finally { await page.close(); }
  });
  await check("Hot Corners require opt-in and a stationary mouse", async () => {
    const page = await openSeededPage({});
    try {
      await command(page, "Enable Hot Corners");
      const overview = page.getByRole("dialog", { name: "Mission Control" });
      await page.mouse.move(1279, 1);
      await page.mouse.move(700, 400);
      await page.waitForTimeout(400);
      assert.equal(await overview.isVisible(), false);
      await page.mouse.move(1279, 1);
      await overview.waitFor({ timeout: 4000 });
      await page.keyboard.press("Escape");
      await command(page, "Disable Hot Corners");
      await page.mouse.move(1279, 1);
      await page.waitForTimeout(400);
      assert.equal(await overview.isVisible(), false);
    } finally { await page.close(); }
  });
}
