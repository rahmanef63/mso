// Use the same routes as the person at the screen, including the iOS Control Center.
export async function chooseShell(page, shell, { force = false } = {}) {
  const current = await page.locator(".workspace").first().getAttribute("data-chrome");
  if (current === "ios") {
    await page.getByRole("button", { name: "Open Control Center", exact: true }).click();
    await page.locator("#cc-chrome-select").selectOption(shell);
    await page.locator(".cc-dialog").waitFor({ state: "hidden" });
  } else {
    const select = page.locator('select[aria-label="Shell chrome"]').first();
    if (current === "windows" && !await select.isVisible()) {
      await page.getByRole("button", { name: "System tray", exact: true }).click();
    }
    await select.selectOption(shell, { force, timeout: 8_000 });
  }
  await page.locator(`.workspace[data-chrome="${shell}"]`).waitFor({ state: "visible", timeout: 8_000 });
}

export async function signOutOfWorkspace(page) {
  if (await page.locator('.workspace[data-chrome="macos"]').count()) {
    const trigger = page.getByRole("menuitem", { name: "MSO menu", exact: true });
    await trigger.click();
    await page.getByRole("menuitem", { name: "Sign out", exact: true }).click();
  } else {
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
  }
}
