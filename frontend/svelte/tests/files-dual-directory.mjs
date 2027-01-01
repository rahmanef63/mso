import assert from "node:assert/strict";

export async function checkDualDirectory(page, files) {
  const left = files.locator(".primary-directory");
  const right = files.locator(".split-pane");
  const divider = files.getByRole("separator", { name: "Resize folder panes" });
  const button = (scope, name) => scope.getByRole("button", { name, exact: true });
  const docs = pane => pane.locator('[data-entry-open="docs"]');
  const more = async name => {
    await button(right, "Secondary folder actions").click();
    await button(right, name).click();
  };
  const child = url => url.pathname === "/api/v1/fs/list" && url.searchParams.get("path") === "/home/fixture/docs";
  await page.route(child, route => route.fulfill({ json: {
    path: "/home/fixture/docs", parent: "/home/fixture", roots: [{ label: "Home", path: "/home/fixture" }],
    entries: [{ name: "inside.md", kind: "file", size: 21 }],
  } }));
  await button(files.locator(".files-sidebar"), "Split View").click();
  await docs(right).waitFor();
  for (const selector of [".finder-list-head", '[data-entry-row="docs"]', '[data-entry-row="file.txt"]']) {
    const boxes = await Promise.all([left, right].map(panel => panel.locator(selector).boundingBox()));
    assert.equal(boxes[0].y, boxes[1].y);
    assert.equal(boxes[0].height, boxes[1].height);
  }
  await docs(left).press("F6");
  assert.ok(await right.evaluate(node => node.contains(document.activeElement)));
  await page.keyboard.press("F6");
  assert.ok(await left.evaluate(node => node.contains(document.activeElement)));
  await divider.press("ArrowLeft");
  assert.equal(await divider.getAttribute("aria-valuenow"), "45");
  await divider.press("Enter");
  assert.equal(await divider.getAttribute("aria-valuenow"), "50");
  await button(right, "Name, sorted ascending").click();
  await button(right, "Name, sorted descending").waitFor();
  assert.ok(await button(left, "Name, sorted ascending").isVisible());
  await docs(right).dblclick();
  await right.locator('[data-entry-open="inside.md"]').waitFor();
  assert.equal(await left.getAttribute("data-drop-dir"), "/home/fixture");
  await button(right, "Split back").click();
  await docs(right).waitFor();
  await more("Icons");
  await right.locator(".icon-cell").first().waitFor();
  assert.ok(await left.locator(".finder-list-head").isVisible());
  await more("List");
  await button(right, "Search secondary folder").click();
  const filter = right.getByRole("searchbox");
  await filter.fill("file.txt");
  await right.locator('[data-entry-open="file.txt"]').click();
  assert.equal(await left.locator(".entry-item.selected").count(), 0);
  await docs(left).dblclick();
  await left.locator('[data-entry-open="inside.md"]').waitFor();
  assert.equal(await filter.inputValue(), "file.txt");
  assert.ok(await right.locator(".entry-item.selected").isVisible());
  await button(right, "Copy 1 to primary").waitFor();
  await button(right, "Move 1 to primary").waitFor();
  const probe = url => url.pathname === "/api/v1/fs/usage" && url.searchParams.get("path") === "/home/fixture/docs/file.txt";
  await page.route(probe, route => route.fulfill({ status: 404, json: {} }));
  const copy = "/api/v1/fs/copy";
  const handleCopy = route => route.fulfill({ json: { ok: true } });
  await page.route("**" + copy, handleCopy);
  const request = page.waitForRequest(req => req.url().endsWith(copy));
  await button(right, "Copy 1 to primary").click();
  assert.deepEqual((await request).postDataJSON(), { from: "/home/fixture/file.txt", to: "/home/fixture/docs/file.txt" });
  await page.unroute("**" + copy, handleCopy);
  await page.unroute(probe);
  await button(right, "Close split pane").click();
  await right.waitFor({ state: "detached" });
  await left.locator("[data-entry-open]").first().press("Alt+ArrowLeft");
  await docs(left).waitFor();
  await page.unroute(child);
}

export async function checkFinderModes(files, touch = false) {
  const button = (scope, name) => scope.getByRole("button", { name, exact: true });
  const activate = control => touch ? control.tap() : control.click();
  const row = files.locator('[data-entry-open="docs"]');
  for (const mode of ["Icons", "Details", "List"]) {
    await activate(button(files, "View"));
    await activate(button(files.locator(".files-popover:popover-open"), mode));
    await row.waitFor();
    if (mode === "List") break;
    assert.equal(await files.locator(".primary-directory .entry-check").count(), 0);
    if (touch) {
      await button(files, "Select").tap();
      await row.tap();
      assert.equal(await row.getAttribute("aria-pressed"), "true");
      await button(files, "Done").tap();
      assert.equal(await files.locator(".primary-directory .entry-check").count(), 0);
    } else {
      await row.click();
      assert.equal(await row.getAttribute("aria-pressed"), "true");
      await row.press("Control+a");
      assert.equal(await files.locator('[data-entry-open][aria-pressed="true"]').count(), 2);
      await row.press("Escape");
      assert.equal(await files.locator("[data-entry-row].selected").count(), 0);
      if (mode === "Details") {
        assert.equal(await files.locator(".finder-list-head button").count(), 4);
        assert.equal((await files.locator('[data-entry-row="docs"]').boundingBox()).height, 20);
        assert.ok(await button(files, "Expand docs").isVisible());
      }
    }
  }
}
