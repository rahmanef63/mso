import assert from "node:assert/strict";

const focused = (locator) => locator.evaluate((el) => el === document.activeElement);
const button = (root, name) => root.getByRole("button", { name, exact: true });

async function touchTarget(control) {
  const box = await control.boundingBox();
  assert.ok(box && box.width >= 44 && box.height >= 44, String(control));
  return box;
}

export async function checkTouchSelection(page, files) {
  const batch = files.locator("[data-batch-bar]");
  await batch.waitFor();
  // Clear is beside Done in the sticky list header. Keep it above the copy target.
  const clear = await touchTarget(button(files, "Clear"));
  const copy = await touchTarget(button(batch, "Copy"));
  assert.ok(clear.y + clear.height <= copy.y);
  assert.ok(await batch.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await button(files, "Select all").press("Enter");
  assert.ok(await focused(button(files, "Clear")));
  assert.equal(await files.locator(".batch-count").textContent(), "3 selected");

  const phone = page.viewportSize();
  for (const viewport of [phone, { width: 320, height: 568 }]) {
    await page.setViewportSize(viewport);
    const all = ["Copy", "Move", "Park", "Batch rename", "Zip", "Delete (3)"];
    assert.equal(await batch.getByRole("button").count(), all.length);
    const row = await Promise.all(all.map((name) => touchTarget(button(batch, name))));
    for (const [index, target] of row.entries()) {
      assert.equal(target.y, row[0].y, "keep all six operations on one row");
      assert.ok(target.x >= (index ? row[index - 1].x + row[index - 1].width : 0));
      assert.ok(target.x + target.width <= viewport.width && target.y + target.height <= viewport.height);
    }
    assert.ok(await batch.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    await touchTarget(button(files, "Done"));
  }
  // Stress the narrowest supported view with an enlarged text preference.
  const workspace = page.locator('.workspace[data-chrome="ios"]').first();
  const zoom = await workspace.evaluate((el) => el.style.getPropertyValue("--text-zoom"));
  await workspace.evaluate((el) => el.style.setProperty("--text-zoom", "1.4"));
  await button(batch, "Copy").press("Enter");
  for (const target of [batch.getByRole("textbox"), button(batch, "Copy here"), button(batch, "Cancel")]) {
    const box = await touchTarget(target);
    assert.ok(box.x >= 0 && box.x + box.width <= 320, "the transfer form must wrap inside a narrow phone");
  }
  await page.keyboard.press("Escape");
  assert.ok(await focused(button(batch, "Copy")));
  await workspace.evaluate((el, value) => el.style.setProperty("--text-zoom", value), zoom);
  await page.setViewportSize(phone);
  for (const action of ["Copy", "Move", "Delete (3)"]) {
    const trigger = button(batch, action);
    await trigger.press("Enter");
    const next = action.startsWith("Delete") ? button(batch, "Cancel") : batch.getByRole("textbox");
    assert.ok(await focused(next));
    await page.keyboard.press("Escape");
    assert.ok(await focused(trigger));
    assert.equal(await files.locator(".batch-count").textContent(), "3 selected");
  }
}

export async function checkTouchSplit(page, files) {
  const tablet = page.viewportSize();
  const rail = files.locator(".files-sidebar");
  await button(rail, "Split View").tap();
  const pane = files.getByRole("region", { name: "Secondary split pane" });
  const filter = pane.getByLabel("Filter split pane");
  await filter.fill("file.txt");
  await pane.locator('[data-entry-row="file.txt"]').waitFor();
  assert.equal(await pane.locator("[data-entry-row]").count(), 1);
  for (const viewport of [tablet, { width: 820, height: 834 }]) {
    await page.setViewportSize(viewport);
    await touchTarget(filter);
    for (const name of ["Split back", "Split forward", "Split parent folder", "Refresh", "Close split pane"]) {
      await touchTarget(button(pane, name));
    }
    assert.ok(await pane.evaluate((node) => node.scrollWidth <= node.clientWidth + 1));
  }
  await filter.fill("");
  const child = "/home/fixture/docs";
  await page.route((url) => url.pathname === "/api/v1/fs/list" && url.searchParams.get("path") === child,
    (route) => route.fulfill({ json: {
      path: child, parent: "/home/fixture", roots: [{ label: "Home", path: "/home/fixture" }],
      entries: [{ name: "inside.md", kind: "file", size: 12 }],
    } }));
  const docs = pane.locator('[data-entry-row="docs"]');
  const inside = pane.locator('[data-entry-row="inside.md"]');
  // A WebKit tap can arrive as a plain click. Only the checkbox should select on iOS.
  const mark = docs.getByRole("checkbox");
  await touchTarget(docs.locator(".file-selection"));
  await mark.tap();
  assert.ok(await mark.isChecked());
  await mark.tap();
  await docs.locator(".split-entry-btn").click();
  await inside.waitFor();
  await page.route((url) => url.pathname === "/api/v1/fs/read" && url.searchParams.get("path") === child + "/inside.md",
    (route) => route.fulfill({ json: "# Split view" }));
  await inside.locator(".split-entry-btn").tap();
  const reader = files.getByLabel("Preview of inside.md");
  const content = reader.locator("[data-markdown-preview]");
  await content.waitFor();
  const footer = files.locator(".files-compact-footer");
  const refresh = button(footer, "Refresh storage usage");
  assert.equal(await footer.locator(".usage-folder").innerText(), "Primary folder · Home");
  assert.equal(await refresh.getAttribute("aria-describedby"), await footer.locator(".usage-folder").getAttribute("id"));
  assert.equal(await refresh.getAttribute("title"), "Refresh storage usage for Home");
  await touchTarget(refresh);
  const title = await content.boundingBox();
  const meta = await reader.locator(".ql-meta-strip").boundingBox();
  const frame = await reader.boundingBox();
  assert.ok(title.y < frame.y + frame.height && meta.y >= title.y + title.height, "the document precedes its details");
  for (const name of ["Edit", "More preview actions", "Close preview", "Formatted", "Source"]) {
    const target = await touchTarget(button(reader, name));
    assert.ok(target.x >= frame.x && target.x + target.width <= frame.x + frame.width);
  }
  await button(reader, "More preview actions").tap();
  await touchTarget(reader.getByRole("link", { name: "Download", exact: true }));
  await page.keyboard.press("Escape");
  assert.ok(await focused(button(reader, "More preview actions")));
  await button(reader, "Close preview").tap();
  await reader.waitFor({ state: "hidden" });
  assert.equal(await footer.locator(".usage-folder").count(), 0);
  assert.equal(await refresh.getAttribute("aria-describedby"), null);
  assert.ok(await inside.isVisible(), "return to the same secondary folder after closing the reader");
  await button(pane, "Split back").tap();
  await docs.waitFor();
  await button(pane, "Split forward").tap();
  await inside.waitFor();
  await button(pane, "Split parent folder").tap();
  await docs.waitFor();
  await button(pane, "Stack").tap();
  await button(pane, "Side").tap();
  await button(pane, "Close split pane").tap();
  await pane.waitFor({ state: "detached" });
  await page.setViewportSize(tablet);
}
