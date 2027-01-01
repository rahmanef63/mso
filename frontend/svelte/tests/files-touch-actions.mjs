import assert from "node:assert/strict";

export async function checkTouchActions(page, files, menu, pad) {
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
  for (const row of geometry) assert.deepEqual(row, [pad ? 222 : 206, 44, 28, 20, pad ? 46 : 42]);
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
