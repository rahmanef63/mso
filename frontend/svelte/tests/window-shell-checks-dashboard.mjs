import assert from "node:assert/strict";
import { expect } from "@playwright/test";

/** Inspect the tile without clicking inside it: Playwright would scroll it into view. */
async function expectSelectedTile(page, app) {
  const selected = page.locator('.dash-windows-grid .win-frame[data-focused="true"]');
  await expect(selected).toHaveAttribute("data-win-app", app);
  await expect.poll(() => selected.evaluate((tile) => {
    const header = document.querySelector(".dash-header").getBoundingClientRect();
    const rect = tile.getBoundingClientRect();
    return rect.top >= header.bottom && rect.bottom <= innerHeight;
  }), { message: "the header and the full selected tile must fit" }).toBe(true);
}

export async function checkDashboardWindows(page, search) {
  const rect = await search.boundingBox();
  assert.ok(rect.y > 0 && rect.y + rect.height < 800, "application opens above the fold");
  await search.fill("fixture");
  await page.locator(".dash-crumb-home").click();
  const resume = page.getByRole("button", { name: "Resume Processes" });
  await expect(resume).toBeVisible();
  await resume.press("Space");
  await expect(page.locator('.win-frame[data-win-app="processes"]')).toBeFocused();
  assert.equal(await search.inputValue(), "fixture");
  await page.locator(".dash-crumb-home").click();
  await page.getByRole("button", { name: "Restore Processes" }).click();
  assert.equal(await search.inputValue(), "fixture");

  // The header wraps and two tiles cannot share a row.
  await page.setViewportSize({ width: 768, height: 700 });
  const action = (name) => page.locator(".dash-nav").getByRole("button", { name, exact: true });
  const launchers = page.locator(".dash-nav-row .dash-nav-item");
  const mismatches = await launchers.evaluateAll((buttons) => buttons.filter((button) =>
    !button.getAttribute("aria-label").includes(button.querySelector(".dash-nav-title").textContent.trim())
  ).map((button) => button.title));
  assert.deepEqual(mismatches, []);
  await action("Clipboard").click();
  await expectSelectedTile(page, "clipboard");
  await expect.poll(() => page.evaluate(() => {
    const top = document.querySelector(".dash-header").getBoundingClientRect().bottom;
    return document.querySelector(".dash-overview-btn").getBoundingClientRect().top >= top;
  })).toBe(true);

  await page.setViewportSize({ width: 320, height: 568 });
  await page.locator(".dash-crumb-home").click();
  const titles = page.locator(".dash-nav > .dash-nav-item .dash-nav-title");
  await expect(titles).toHaveCount(2);
  assert.deepEqual(await titles.evaluateAll((nodes) => nodes.map((el) => el.scrollWidth > el.clientWidth)), [false, false]);
  await page.setViewportSize({ width: 768, height: 700 });
  await action("Restore Processes").click();
  await action("Restore Clipboard").click();
  await expectSelectedTile(page, "clipboard");

  await action("Open Processes").press("Enter");
  await expectSelectedTile(page, "processes");
  await page.locator(".dash-crumb-home").click();
  await expect(action("Restore Processes")).toBeInViewport({ ratio: 1 });
  await action("Restore Processes").click();
  await action("Restore Clipboard").click();
  await expectSelectedTile(page, "clipboard");
  assert.equal(await search.inputValue(), "fixture");

  // Filtering the sidebar must not undo an intentional scroll on the workspace.
  const surface = page.locator(".dash-shell");
  await expect.poll(() => surface.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await surface.evaluate((el) => el.scrollTo(0, 0));
  await page.getByRole("searchbox", { name: "Filter apps" }).fill("clip");
  await expect(page.locator(".dash-nav-row")).toHaveCount(1);
  assert.equal(await surface.evaluate((el) => el.scrollTop), 0);
  assert.equal(await page.evaluate(() => window.scrollY), 0);
  await action("Clipboard").click();
  await expectSelectedTile(page, "clipboard");

  // Crossing the grid breakpoint must not strand the second tile below the fold.
  await page.setViewportSize({ width: 1366, height: 768 });
  await expectSelectedTile(page, "clipboard");
  await page.setViewportSize({ width: 768, height: 700 });
  await expectSelectedTile(page, "clipboard");
}
