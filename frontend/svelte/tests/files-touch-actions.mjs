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
