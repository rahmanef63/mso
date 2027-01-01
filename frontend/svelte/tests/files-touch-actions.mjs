import assert from "node:assert/strict";

export async function checkPadGroups(page, files) {
  const toolbar = files.locator(".ios-files-top");
  const view = toolbar.getByRole("button", { name: "View", exact: true });
  const actions = toolbar.getByRole("button", { name: "Actions", exact: true });
  const search = toolbar.getByRole("searchbox");
  const filter = toolbar.getByLabel("Filter by file type");
  const buttons = [view, actions, search, filter];
  let end = 0;
  for (const [index, button] of buttons.entries()) {
    const box = await button.boundingBox();
    assert.ok(box.width >= 44 && box.height >= 44);
    assert.ok(box.x + .1 >= end + (index === 1 ? 12 : 0), "views and actions stay separate");
    assert.ok(await button.evaluate(el => {
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    }), "a visible tool receives the center tap");
    end = box.x + box.width;
  }
  await view.tap();
  const picker = toolbar.locator('.files-popover:popover-open[aria-label="View"]');
  await picker.waitFor();
  assert.deepEqual((await picker.locator("button").allTextContents()).map(t => t.trim()), ["Icons", "List", "Columns", "Gallery", "Details", "Tree"]);
  assert.equal(await picker.locator('[aria-pressed="true"]').count(), 1);
  assert.ok(await picker.locator("button").evaluateAll(items => items.every(el => el.offsetHeight >= 44)));
  await page.keyboard.press("Escape");
  assert.ok(await view.evaluate(el => el === document.activeElement));
  const first = await actions.boundingBox();
  assert.equal(Math.round(end - first.x), 160);
  await actions.tap();
  const panel = toolbar.locator(".files-popover:popover-open");
  await panel.waitFor();
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "hidden" });
  await search.tap();
  await search.fill("file.txt");
  await search.press("Escape");
  assert.equal(await search.inputValue(), "");
  assert.ok(await view.isVisible());
}

export async function checkTouchActions(page, files, menu, pad) {
  if (pad) await checkPadGroups(page, files);
  const trigger = await menu.boundingBox();
  assert.ok(trigger.width >= 44 && trigger.height >= 44);
  await menu.tap();
  const panel = files.getByRole("group", { name: "Actions menu for file.txt" });
  await panel.waitFor();
  const box = await panel.boundingBox();
  assert.equal(box.width, 238);
  assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= page.viewportSize().width
    && box.y + box.height <= page.viewportSize().height);
  const items = panel.locator("button, a");
  assert.deepEqual((await items.allTextContents()).map((s) => s.trim()),
    ["Open", "Preview", "Rename", "Copy path", "Download", "Download as Zip", "Delete"]);
  const geometry = await items.evaluateAll((rows) => rows.map((row) => {
    const icon = row.querySelector('svg[aria-hidden="true"]').getBoundingClientRect();
    const target = row.getBoundingClientRect();
    const label = row.querySelector("span").getBoundingClientRect();
    return [target.width, target.height, icon.width, icon.height, label.x - target.x];
  }));
  for (const [index, row] of geometry.entries()) {
    if (index < 3) {
      assert.ok(Math.abs(row[0] - 206 / 3) < .1);
      assert.deepEqual(row.slice(1, 4), [56, 22, 22]);
    } else assert.deepEqual(row, [pad ? 222 : 206, 44, 28, 20, pad ? 46 : 42]);
  }
  const quick = await panel.locator(".entry-quick").boundingBox();
  assert.deepEqual([quick.x - box.x, quick.y - box.y, quick.width, quick.height], [10, 10, 218, 56]);
  assert.equal(await panel.getByRole("separator").count(), 2);
  await page.keyboard.press("ArrowRight");
  assert.equal(await panel.evaluate((node) => node.ownerDocument.activeElement.innerText.trim()), "Preview");
  await page.keyboard.press("ArrowLeft");
  assert.equal(await panel.evaluate((node) => node.ownerDocument.activeElement.innerText.trim()), "Open");
  const download = panel.getByRole("link", { name: "Download", exact: true });
  assert.equal(await download.getAttribute("download"), "file.txt");
  const href = new URL(await download.getAttribute("href"), page.url());
  assert.equal(href.pathname, "/api/v1/fs/raw");
  assert.equal(href.searchParams.get("path"), "/home/fixture/file.txt");
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  assert.ok(await download.evaluate((el) => el.matches(":focus-visible")));
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "hidden" });
  assert.ok(await menu.evaluate((el) => el === document.activeElement));
}
