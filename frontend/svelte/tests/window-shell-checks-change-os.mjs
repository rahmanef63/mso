/** Playwright's dispatchEvent sends "contextmenu" as a plain event without coordinates. */
const openMenu = (page, x, y) => page.locator("main[data-shell]").evaluate((node, at) =>
  node.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: at.x, clientY: at.y })), { x, y });

export async function runChangeOsChecks({ check, browser, base }) {
  await check("right-click Change OS switches shells and keeps the desktop choice", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      await page.addInitScript(() => localStorage.setItem("mso:onboarding:v1", "done"));
      await page.goto(base + "/processes");
      await page.locator('[data-win-app="processes"] input[type="search"]').waitFor();
      for (const choice of ["windows", "macos"]) {
        await openMenu(page, 1230, 740);
        const parent = page.getByRole("menu", { name: "Context menu" });
        const owner = page.locator('[data-menu-item-id="change-os"]');
        await owner.hover();
        const submenu = page.getByRole("menu", { name: "Change OS" });
        await submenu.waitFor();
        if (!await parent.isVisible()) throw new Error("the desktop menu must stay open beside its submenu");
        // Compare the settled boxes. Mid-animation both are scaled down and hide an overlap.
        await page.waitForFunction(() => document.getAnimations().every((a) => !a.effect?.target?.matches?.(".ctx-menu")));
        const [main, side] = [await parent.boundingBox(), await submenu.boundingBox()];
        if (side.x + side.width > 1280 || side.x + side.width > main.x + 8) throw new Error("no room on the right, so the submenu must open on the left");
        const item = await owner.boundingBox();
        if (side.y > item.y || side.y + side.height > 800) throw new Error("the submenu must start at its item and stay on screen");
        // Keyboard: Right enters the submenu, Left returns to its item, and the parent stays open.
        await owner.focus();
        await page.keyboard.press("ArrowRight");
        await page.waitForFunction(() => document.activeElement?.closest('[role="menu"]')?.getAttribute("aria-label") === "Change OS");
        await page.keyboard.press("ArrowLeft");
        await submenu.waitFor({ state: "detached" });
        await page.waitForFunction(() => document.activeElement?.getAttribute("data-menu-item-id") === "change-os");
        await owner.click();
        await page.getByRole("menu", { name: "Change OS" }).locator(`[data-menu-item-id="shell-${choice}"]`).click();
        await page.locator(`main[data-shell="${choice}"]`).waitFor();
        if (choice === "windows") await page.reload();
        await page.locator(`main[data-shell="${choice}"]`).waitFor();
      }
    } finally { await page.close(); }
  });

  await check("Change OS opens in place on a phone and a second tap closes it", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      await page.addInitScript(() => localStorage.setItem("mso:onboarding:v1", "done"));
      await page.goto(base + "/");
      await page.locator("main[data-shell]").waitFor();
      await openMenu(page, 200, 700);
      const owner = page.locator('[data-menu-item-id="change-os"]'), submenu = page.getByRole("menu", { name: "Change OS" });
      await owner.tap();
      await submenu.waitFor();
      await owner.tap();
      await submenu.waitFor({ state: "detached" });
      await owner.tap();
      const box = await page.locator('[data-menu-item-id="shell-android"]').boundingBox();
      if (box.height < 44 || box.x + box.width > 390) throw new Error("submenu items must be full-size targets on screen");
      await page.locator('[data-menu-item-id="shell-android"]').tap();
      await page.locator('main[data-shell="android"]').waitFor();
    } finally { await page.close(); }
  });
}
