import assert from "node:assert/strict";

export async function checkPhoneWindow(page, shell) {
  const field = page.locator("#clipboard-snippet-input");
  const draft = "Unsaved rotation test";
  await field.fill(draft);
  const win = page.locator('[data-win-app="clipboard"]');
  const id = await win.getAttribute("data-win-id");
  assert.ok(id);
  const android = shell === "android";
  await page.locator(android ? '.android-nav-btn[aria-label="Home"]' : ".ios-sheet-footer .ios-home-indicator").tap();
  await win.waitFor({ state: "hidden" });
  if (android) {
    const recents = page.locator('.android-nav-btn[aria-label="Recents"]');
    await recents.tap();
    const dialog = page.getByRole("dialog", { name: "Recent apps" });
    const close = dialog.getByRole("button", { name: "Close", exact: true });
    await close.waitFor();
    assert.ok((await close.boundingBox()).height >= 48);
    assert.ok(await close.evaluate((el) => el === document.activeElement));
    await page.keyboard.press("Shift+Tab");
    assert.ok(await dialog.evaluate((el) => el.contains(document.activeElement)));
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.ok(await recents.evaluate((el) => el === document.activeElement));
    await recents.tap();
    await dialog.locator(".android-recent-open").tap();
  } else {
    await page.locator(".ios-min-pill").filter({ hasText: "Clipboard" }).tap();
  }
  await field.waitFor();
  assert.equal(await win.getAttribute("data-win-id"), id);
  assert.equal(await field.inputValue(), draft);

  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { left: 44, right: 44, top: 0, bottom: 21 } });
  await page.setViewportSize({ width: 568, height: 320 });
  await page.waitForFunction(() => innerWidth === 568 && innerHeight === 320);
  const controls = [win, field, page.locator(".mab-back"), page.locator(".mab-close")];
  if (android) controls.push(page.locator(".android-shade-trigger"));
  for (const control of controls) {
    const box = await control.boundingBox();
    assert.ok(box && box.x >= 44 && box.x + box.width <= 524, `${shell} cutout: ${JSON.stringify(box)}`);
  }
  assert.equal(await field.inputValue(), draft);
  await page.locator(".mab-close").tap();
  await win.waitFor({ state: "detached" });
  if (android) {
    await page.locator(".android-drawer-trigger").tap();
    const cells = page.locator(".android-drawer-cell");
    await cells.first().waitFor();
    assert.ok(await cells.evaluateAll((items) => {
      const grid = items[0].parentElement.getBoundingClientRect();
      return items[0].getBoundingClientRect().bottom <= grid.bottom && items.every((item) => {
        const cell = item.getBoundingClientRect();
        const label = item.querySelector(".android-drawer-label").getBoundingClientRect();
        return label.height >= 12 && label.bottom <= cell.bottom && cell.height >= 48;
      });
    }), "the scrolling app drawer must keep each label below its icon and inside its touch target");
    await cells.last().scrollIntoViewIfNeeded();
    await page.locator(".android-drawer-search").fill("clipboard");
    await cells.filter({ hasText: "Clipboard" }).tap();
    assert.equal(await field.inputValue(), "", "closing the window must discard its draft");
  }
}
