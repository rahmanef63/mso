import assert from "node:assert/strict";
import { touchTarget, waitForWorkspaceSize } from "./files-touch-geometry.mjs";

const focused = (locator) => locator.evaluate((el) => el === document.activeElement);
const button = (root, name) => root.getByRole("button", { name, exact: true });

async function checkActionGroups(batch, viewport, count) {
  await waitForWorkspaceSize(batch.page(), viewport);
  const first = count === 1 ? ["Copy", "Move"] : ["Copy", "Move", "Park"];
  const last = [count === 1 ? "Park" : "Batch rename", "Zip", `Delete (${count})`];
  const groups = batch.locator(".batch-group");
  assert.equal(await groups.count(), 2);
  assert.equal(await batch.getByRole("button").count(), first.length + last.length);
  const boxes = await Promise.all([groups.first().boundingBox(), groups.last().boundingBox()]);
  assert.ok(boxes[1].x - boxes[0].x - boxes[0].width >= 8, "keep a visible gap between action groups");
  const firstTarget = await touchTarget(button(batch, first[0]));
  let end = 0;
  for (const [index, names] of [first, last].entries()) {
    for (const name of names) {
      const action = button(groups.nth(index), name);
      const target = await touchTarget(action);
      assert.equal(target.y, firstTarget.y, "keep operations on one row");
      assert.ok(target.x >= end + (end ? 2 : 0), "separate adjacent touch targets");
      assert.ok(await action.evaluate((el) => {
        const box = el.querySelector("svg").getBoundingClientRect();
        return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
      }), "the displayed icon must receive taps");
      end = target.x + target.width;
      assert.ok(end <= viewport.width && target.y + target.height <= viewport.height);
      assert.ok(await action.locator("span").evaluate((el) => {
        const box = el.getBoundingClientRect();
        return getComputedStyle(el).clipPath === "none" && box.height <= Math.ceil(parseFloat(getComputedStyle(el).lineHeight));
      }), `${name} must stay visible on one line`);
    }
  }
  assert.ok(await batch.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
}

export async function checkTouchSelection(page, files) {
  const batch = files.locator("[data-batch-bar]");
  await batch.waitFor();
  // Clear is beside Done in the list header. Keep it above the copy target.
  const clear = await touchTarget(button(files, "Clear"));
  const copy = await touchTarget(button(batch, "Copy"));
  assert.ok(clear.y + clear.height <= copy.y);
  const list = files.locator('.entry-list[data-view-mode="list"]');
  const listBox = await list.boundingBox();
  const mark = await list.getByRole("checkbox", { checked: true }).boundingBox();
  assert.equal(mark.x + mark.width / 2 - listBox.x, 29, "align checks to the standard inset");
  const phone = page.viewportSize();
  const narrow = { width: 320, height: 568 };
  await checkActionGroups(batch, phone, 1);
  await page.setViewportSize(narrow);
  await checkActionGroups(batch, narrow, 1);
  const compact = await list.getByRole("checkbox", { checked: true }).boundingBox();
  assert.equal(compact.x + compact.width / 2 - (await list.boundingBox()).x, 22, "save space on narrow phones");
  await button(files, "Select all").press("Enter");
  assert.ok(await focused(button(files, "Clear")));
  assert.equal(await files.locator(".batch-count").textContent(), "3 selected");

  for (const viewport of [phone, narrow]) {
    await page.setViewportSize(viewport);
    await checkActionGroups(batch, viewport, 3);
    await touchTarget(button(files, "Done"));
  }
  // Stress the narrowest supported view with an enlarged text preference.
  const workspace = page.locator('.workspace[data-chrome="ios"]').first();
  const zoom = await workspace.evaluate((el) => el.style.getPropertyValue("--text-zoom"));
  for (const scale of ["1.209", "2", "1.4"]) {
    await workspace.evaluate((el, value) => el.style.setProperty("--text-zoom", value), scale);
    const actions = batch.locator(".batch-operations button");
    assert.equal(await actions.count(), 6);
    assert.ok(await actions.evaluateAll((buttons) => buttons.every((button) => {
      const label = button.querySelector("span");
      const r = label.getBoundingClientRect();
      const icon = button.querySelector("svg").getBoundingClientRect();
      return getComputedStyle(label).clipPath === "none" && r.width > 0 && r.height > 0
        && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight
        && button.contains(document.elementFromPoint(icon.x + icon.width / 2, icon.y + icon.height / 2));
    })), `show all six captions before focus and preserve hit targets at ${scale}×`);
  }
  await button(batch, "Copy").press("Enter");
  for (const target of [batch.getByRole("textbox"), button(batch, "Copy here"), button(batch, "Cancel")]) {
    const box = await touchTarget(target);
    assert.ok(box.x >= 0 && box.x + box.width <= 320, "the transfer form must wrap inside a narrow phone");
  }
  await page.keyboard.press("Escape");
  assert.ok(await focused(button(batch, "Copy")));
  for (const name of ["Copy", "Move", "Park", "Batch rename", "Zip", "Delete (3)"]) {
    const action = button(batch, name);
    if (name !== "Copy") await page.keyboard.press("Tab");
    assert.ok(await focused(action));
    await touchTarget(action);
    assert.ok(await action.locator("span").evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return getComputedStyle(el).clipPath === "none" && rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight;
    }), `show the focused ${name} caption at enlarged text size`);
  }
  // Switching from keyboard to touch must not move Delete out from under the tap.
  await button(batch, "Batch rename").focus();
  await button(batch, "Delete (3)").tap();
  await button(batch, "Confirm delete (3)").waitFor();
  await page.keyboard.press("Escape");
  assert.ok(await focused(button(batch, "Delete (3)")));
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
  const primary = files.locator(".primary-directory");
  const filter = pane.getByLabel("Filter split pane");
  const menu = button(pane, "Secondary folder actions");
  const search = button(pane, "Search secondary folder");
  const more = async (name) => { await menu.tap(); await button(pane, name).tap(); };
  for (const viewport of [tablet, { width: 820, height: 834 }]) {
    await page.setViewportSize(viewport);
    for (const name of ["Split back", "Close split pane"]) await touchTarget(button(pane, name));
    await touchTarget(menu);
    await touchTarget(search);
    if (await button(pane, "Split forward").isVisible()) await touchTarget(button(pane, "Split forward"));
    await menu.tap();
    for (const name of ["Refresh", "Icons", "Stack"]) await touchTarget(button(pane, name));
    await page.keyboard.press("Escape");
    const left = await primary.locator("[data-entry-row]").first().boundingBox();
    const right = await pane.locator("[data-entry-row]").first().boundingBox();
    assert.equal(left.height, right.height);
    assert.ok(Math.abs(left.y - right.y) < 1);
    assert.ok(await pane.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
    await search.tap();
    await touchTarget(filter);
    await filter.fill("file.txt");
    assert.equal(await pane.locator("[data-entry-row]").count(), 1);
    assert.ok(await primary.locator("[data-entry-row]").count() > 1);
    await button(pane, "Done").tap();
  }
  const child = "/home/fixture/docs";
  const modified = await page.evaluate(() => new Date(2027, 0, 1, 9, 48).getTime());
  await page.route((url) => url.pathname === "/api/v1/fs/list" && url.searchParams.get("path") === child,
    (route) => route.fulfill({ json: {
      path: child, parent: "/home/fixture", roots: [{ label: "Home", path: "/home/fixture" }],
      entries: [{ name: "inside.md", kind: "file", size: 12, mtime: modified }],
    } }));
  const docs = pane.locator('[data-entry-row="docs"]');
  const inside = pane.locator('[data-entry-row="inside.md"]');
  await button(pane, "Select").tap();
  const mark = docs.getByRole("checkbox");
  await touchTarget(docs.locator(".file-selection"));
  await mark.tap();
  assert.ok(await mark.isChecked());
  await mark.tap();
  await button(pane, "Done").tap();
  await docs.locator("[data-entry-open]").click();
  await inside.waitFor();
  await page.route((url) => url.pathname === "/api/v1/fs/read" && url.searchParams.get("path") === child + "/inside.md",
    (route) => route.fulfill({ json: "# Split view" }));
  await inside.locator("[data-entry-open]").tap();
  const reader = files.getByLabel("Preview of inside.md");
  const content = reader.locator("[data-markdown-preview]");
  await content.waitFor();
  const modifiedCell = reader.locator(".ql-meta-strip > div").filter({ hasText: "Modified" }).locator("dd");
  assert.equal(await modifiedCell.innerText(), "2027-01-01 09:48", "preview uses the secondary listing date");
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
  assert.equal(await footer.locator(".usage-folder").innerText(), "Primary folder · Home");
  assert.equal(await refresh.getAttribute("aria-describedby"), await footer.locator(".usage-folder").getAttribute("id"));
  assert.ok(await inside.isVisible(), "return to the same secondary folder after closing the reader");
  await button(pane, "Split back").tap();
  await docs.waitFor();
  assert.equal(await footer.locator(".usage-folder").count(), 0);
  assert.equal(await refresh.getAttribute("aria-describedby"), null);
  if (await button(pane, "Split forward").isVisible()) await button(pane, "Split forward").tap();
  else await more("Split forward");
  await inside.waitFor();
  if (await button(pane, "Split parent folder").isVisible()) await button(pane, "Split parent folder").tap();
  else await more("Split parent folder");
  await docs.waitFor();
  await more("Stack");
  await more("Side");
  const searchPrimary = files.getByRole("searchbox", { name: "Search primary folder · Home" });
  await searchPrimary.focus();
  const cancel = await touchTarget(button(files, "Cancel search"));
  const assistant = await page.locator(".ios-sheet-stage > .mobile-app-bar .mab-ai").boundingBox();
  assert.ok(cancel.x + cancel.width <= assistant.x, "expanded search leaves the shell controls clear");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 844 });
  const showSecondary = button(files, "Show secondary folder");
  await showSecondary.tap();
  await primary.waitFor({ state: "hidden" });
  assert.equal(await searchPrimary.getAttribute("placeholder"), "Search primary");
  await searchPrimary.focus();
  await primary.waitFor({ state: "visible" });
  await page.keyboard.press("Escape");
  await showSecondary.tap();
  await docs.waitFor();
  await button(pane, "Close split pane").tap();
  await pane.waitFor({ state: "detached" });
  assert.equal(await files.getByRole("searchbox", { name: "Search Home" }).getAttribute("placeholder"), "Search");
  await page.setViewportSize(tablet);
}
