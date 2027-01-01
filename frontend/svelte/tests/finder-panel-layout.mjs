import assert from "node:assert/strict";
import { expect } from "@playwright/test";

export function mockFinderListing(page) {
  const path = "/home/fixture";
  const entries = [
    { name: "docs", kind: "dir", size: 0 },
    { name: "notes.txt", kind: "file", size: 10 },
    { name: "README.md", kind: "file", size: 24 },
  ];
  return page.route("**/api/v1/fs/list**", route => route.fulfill({
    json: { path, parent: "/home", roots: [{ label: "Home", path }], entries },
  }));
}

// Drag the live grip. Assigning a style width bypasses frame state and its resize observer.
async function resize(frame, width, height) {
  const mouse = frame.page().mouse;
  const grip = height ? "se" : "e";
  const edge = await frame.locator(`[data-resize-dir="${grip}"]`).boundingBox();
  const rect = await frame.boundingBox();
  const x = edge.x + edge.width / 2, y = edge.y + edge.height / 2;
  await mouse.move(x, y);
  await mouse.down();
  await mouse.move(x + width - rect.width, y + (height ?? rect.height) - rect.height, { steps: 4 });
  await mouse.up();
  await expect(frame).toHaveCount(1);
  await expect(frame).toHaveCSS("width", width + "px");
  if (height) await expect(frame).toHaveCSS("height", height + "px");
}

async function folderActions(frame, toolbar) {
  const button = name => toolbar.getByRole("button", { name, exact: true });
  const filter = toolbar.getByLabel("Filter by file type");
  const search = toolbar.getByRole("searchbox");
  const file = frame.locator('[data-entry-row="README.md"]');
  await expect(toolbar.getByRole("group", { name: "Folder actions" })).toBeVisible();
  await expect(filter).toHaveCount(1);
  await button("Copy path").focus();
  for (const control of [filter, button("New folder"), button("More commands"), search]) {
    await frame.page().keyboard.press("Tab");
    await expect(control).toBeFocused();
  }
  await search.fill("missing-name");
  await expect(file).toBeHidden();
  await button("Clear search").click();
  await expect(search).toBeFocused();
  await expect(file).toBeVisible();
  await filter.selectOption("dir");
  await expect(file).toBeHidden();
  await expect(frame.locator('[data-entry-row="docs"]')).toBeVisible();
  await filter.selectOption("all");
  await expect(file).toBeVisible();
  await expect.poll(() => file.evaluate(el => {
    const table = el.closest(".finder-table-shell").getBoundingClientRect();
    const row = el.getBoundingClientRect();
    return table.right - row.right;
  })).toBeGreaterThanOrEqual(12);
  const row = await file.boundingBox();
  await frame.page().mouse.click(row.x + row.width - 5, row.y + row.height / 2, { button: "right" });
  const itemMenu = file.locator(".entry-menu-btn");
  await expect(itemMenu).toHaveAttribute("aria-expanded", "true");
  await frame.page().keyboard.press("Escape");
  await expect(itemMenu).toBeFocused();
  await button("Edit path").click();
  const address = toolbar.getByLabel("Folder address");
  await expect(address).toBeFocused();
  assert.ok((await address.boundingBox()).width >= 120, "the full synthetic path fits when editing");
  await address.press("Escape");
  await expect(button("Edit path")).toBeFocused();
}

async function shortWindow(frame) {
  const docs = frame.locator('[data-entry-row="docs"]');
  const menu = docs.locator(".entry-menu-btn"), check = docs.locator(".entry-check");
  await docs.locator(".entry-row").click();
  await expect(frame.locator(".files-controls-wrap.has-selection")).toBeVisible();
  await expect(menu).toHaveCSS("opacity", "1");
  await frame.page().mouse.move(1, 1);
  await expect(menu).toHaveCSS("opacity", "0");
  await expect(check).toHaveCSS("opacity", "0");
  await frame.page().keyboard.press("Tab");
  await expect(menu).toBeFocused();
  await expect(menu).toHaveCSS("opacity", "1");
  await expect(check).toHaveCSS("opacity", "1");
  await menu.click();
  await frame.page().mouse.move(1, 1);
  await expect(menu).toHaveAttribute("aria-expanded", "true");
  await expect(menu).toHaveCSS("opacity", "1");
  await frame.page().keyboard.press("Escape");
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  await resize(frame, 240, 180);
  const area = frame.locator(".files-body.has-sidebar");
  await expect.poll(async () => (await area.boundingBox()).height).toBeGreaterThanOrEqual(70);
  const last = frame.locator(".entry-row").last();
  await last.focus();
  await expect.poll(() => last.evaluate(el => {
    const box = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  })).toBe(true);
  await last.click();
  await expect(last).toHaveAttribute("aria-pressed", "true");
}

export async function finderPanel(frame, fits) {
  const toolbar = frame.locator(".finder-toolbar");
  await expect(frame.locator('.files-shell[data-files-state="ready"]')).toHaveCount(1);
  for (const width of [900, 240, 599, 600, 705, 799, 800, 1049, 1050, 1200, 900]) {
    await resize(frame, width);
    await fits(frame, [".files-shell", ".finder-toolbar", ".files-tools"]);
    if ([240, 799, 1200].includes(width)) await folderActions(frame, toolbar);
    const title = frame.locator(":scope > .win-bar");
    const toggle = frame.getByRole("button", { name: "Toggle sidebar", exact: true });
    if (width < 800) {
      await expect(frame.locator("[data-window-rail-toggle]")).toBeHidden();
      await toggle.press("Enter");
      const drawer = frame.locator(".files-sidebar");
      await expect(drawer).toBeVisible();
      await drawer.page().keyboard.press("Tab");
      assert.ok(await drawer.evaluate(node => node.contains(document.activeElement)));
      await drawer.page().keyboard.press("Escape");
      await expect(drawer).toBeHidden();
      await expect(toggle).toBeFocused();
      await expect(frame.getByRole("searchbox").first()).toBeVisible();
      const [top, row] = await Promise.all([title.boundingBox(), toolbar.boundingBox()]);
      assert.ok(top.y + top.height <= row.y + 1, "narrow window keeps its own title row");
      continue;
    }
    const compact = width < 1050;
    await expect(title).toHaveCSS("height", compact ? "40px" : "52px");
    await expect(toolbar).toHaveCSS("height", compact ? "40px" : "52px");
    const search = toolbar.getByRole("searchbox");
    await expect(search).toHaveCSS("width", "130px");
    await expect(search).toHaveCSS("height", compact ? "24px" : "36px");
    await expect(toolbar.locator(".finder-trail")).toBeVisible();
    await fits(frame, [".finder-trail-tail", ".files-location [aria-current=location]"]);
    const [field, tools, frameBox] = await Promise.all([
      search.boundingBox(), toolbar.locator(".files-tools").boundingBox(), frame.boundingBox(),
    ]);
    assert.ok(tools.x + tools.width + 8 <= field.x, "the tools leave a gap before Search");
    assert.ok(field.x + field.width <= frameBox.x + frameBox.width - 8, "Search clears the resize edge");
    const view = toolbar.locator(".file-modes > button:visible");
    await expect(view).toHaveCount(compact ? 0 : 1);
    if (!compact) {
      await view.press("ArrowDown");
      const modes = toolbar.locator(".file-modes .files-popover:popover-open button");
      await expect(modes).toHaveCount(6);
      await expect(modes.first()).toBeFocused();
      await modes.first().press("End");
      await expect(modes.last()).toBeFocused();
      await modes.last().press("Escape");
      await expect(view).toBeFocused();
    }
    if (width === 800 || width === 1200) {
      const more = toolbar.getByRole("button", { name: "More commands" });
      await more.press("ArrowDown");
      const popup = toolbar.locator(".files-popover:popover-open");
      await expect(popup.getByRole("button", { name: "Upload files" })).toBeVisible();
      await expect(popup.getByRole("button", { name: "Refresh", exact: true })).toBeVisible();
      await expect(popup.locator(".compact-views button:visible")).toHaveCount(compact ? 6 : 0);
      await popup.getByRole("button", { name: "Upload files" }).press("Escape");
      await expect(more).toBeFocused();
    }
    const rail = frame.locator(".files-sidebar");
    await expect(rail).toHaveCSS("width", "240px");
    const bar = await toolbar.boundingBox();
    const side = await rail.boundingBox();
    assert.ok(Math.abs(side.y - bar.y - bar.height) <= 1, "sidebar and toolbar meet on the same baseline");
    assert.ok(Math.abs(side.x + side.width - bar.x) <= 1, "toolbar starts beside the sidebar");
    if (width === 800 || width === 1050) {
      await toggle.click();
      await expect(rail).toBeHidden();
      const [buttons, collapsed] = await Promise.all([title.boundingBox(), toolbar.boundingBox()]);
      assert.ok(buttons.x + buttons.width <= collapsed.x, "collapsed tools clear the window controls");
      const toggleBox = await toggle.boundingBox();
      const navBox = await toolbar.locator(".files-nav").boundingBox();
      assert.ok(toggleBox.x >= buttons.x + buttons.width, "sidebar button clears the title");
      assert.ok(navBox.x - toggleBox.x - toggleBox.width <= 16, "the navigation group follows the toggle");
      await toggle.click();
      await expect(rail).toBeVisible();
      await expect(toolbar).toHaveCSS("height", compact ? "40px" : "52px");
    }
  }
  await shortWindow(frame);
}
