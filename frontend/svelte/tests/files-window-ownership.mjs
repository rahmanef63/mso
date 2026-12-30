import assert from "node:assert/strict";
import { drag } from "./window-shell-checks-interactions.mjs";

const settle = (page) => page.evaluate(() => new Promise((done) =>
  requestAnimationFrame(() => requestAnimationFrame(() => done(true)))));

async function assertInert(page, locator, frame, edge = false) {
  const b = await locator.boundingBox();
  const x = b.x + (edge ? b.width - 4 : b.width / 2), y = b.y + b.height / 2;
  assert.ok(await locator.evaluate((el, point) => el.contains(document.elementFromPoint(...point)), [x, y]));
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 12, y + 8, { steps: 4 });
  await settle(page);
  const active = await frame.evaluate((el) => el.classList.contains("interacting"));
  await page.mouse.up();
  assert.equal(active, false, "a control or a popover must never lend its pointer to the frame");
}

export async function checkWindowGrip({ page, files, moves }, frame, shell) {
  assert.equal(await frame.count(), 1);
  assert.equal(await frame.locator(".win-frame").count(), 0);
  assert.equal(await frame.locator(":scope > .win-bar").count(), 1);
  assert.deepEqual(await files.evaluate((el) => [el, el.closest(".win-body")].map((p) => getComputedStyle(p).padding)), ["0px", "0px"]);
  const handle = shell === "macos" ? files.locator('.files-location [aria-current="location"]') : frame.locator(".win-title");
  await handle.waitFor();
  await settle(page);
  const original = await frame.boundingBox();
  async function begin() {
    const b = await handle.boundingBox();
    await drag(page, handle, b.x + b.width / 2 + 32, b.y + b.height / 2 + 16);
  }
  await begin();
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await settle(page);
  assert.deepEqual(await frame.boundingBox(), original);
  await begin();
  await page.mouse.up();
  await settle(page);
  const moved = await frame.boundingBox();
  assert.ok(moved.x > original.x + 25, shell + " title moves the window");
  if (shell === "macos") {
    await handle.dblclick();
    await page.locator('.win-frame[data-win-app="files"][data-maximized=true]').waitFor();
    await handle.dblclick();
    await settle(page);
    assert.deepEqual(await frame.boundingBox(), moved);
    await assertInert(page, files.getByRole("searchbox").first(), frame);
    const more = files.getByRole("button", { name: "More commands", exact: true });
    await more.click();
    const popover = files.locator(".files-popover:popover-open");
    await popover.waitFor();
    await assertInert(page, popover, frame, true);
    await page.keyboard.press("Escape");
    await popover.waitFor({ state: "hidden" });
    const edit = files.getByRole("button", { name: "Edit path", exact: true });
    await edit.click();
    const input = files.getByRole("textbox", { name: "Folder address" });
    await input.waitFor();
    await assertInert(page, input, frame);
    await input.press("Escape");
    assert.deepEqual(await frame.boundingBox(), moved);
  }
  assert.equal(moves.length, 0);
  console.log("PASS", shell, "one frame, title drag, Escape and independent controls");
}

export async function checkExternalDrop({ page, files, moves }, frame, root) {
  const row = files.locator('[data-entry-row="photos"]');
  const geometry = await frame.boundingBox();
  const dataTransfer = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.items.add(new File(["sample"], "sample.txt", { type: "text/plain" }));
    return data;
  });
  const start = await row.boundingBox();
  await row.dispatchEvent("dragover", { dataTransfer });
  const banner = files.locator(".drop-banner");
  await banner.waitFor();
  assert.equal(await banner.locator("code").textContent(), root + "/photos");
  assert.deepEqual(await row.boundingBox(), start, "the upload affordance cannot move a drop target");
  assert.ok(await row.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(box.x + 48, box.y + box.height / 2));
  }));
  await row.dispatchEvent("dragleave", { dataTransfer });
  await banner.waitFor({ state: "detached" });
  assert.equal(await files.locator(".is-drop-target").count(), 0);
  assert.deepEqual(await frame.boundingBox(), geometry);
  assert.equal(moves.length, 0);
  const uploads = [];
  await page.route("**/api/v1/fs/upload", (route) => {
    uploads.push(route.request().postDataBuffer()?.toString("utf8") ?? "");
    return route.fulfill({ json: { written: 1, failed: [] } });
  });
  await row.dispatchEvent("dragover", { dataTransfer });
  await banner.waitFor();
  const response = page.waitForResponse("**/api/v1/fs/upload", { timeout: 5000 });
  await row.dispatchEvent("drop", { dataTransfer });
  await response;
  await banner.waitFor({ state: "detached" });
  await files.locator('[data-upload-progress]').waitFor({ state: "detached" });
  assert.equal(uploads.length, 1);
  assert.ok(uploads[0].includes('name="dest"\r\n\r\n' + root + "/photos\r\n"));
  assert.ok(uploads[0].includes('filename="sample.txt"'));
  assert.equal(moves.length, 0);
  assert.equal(await files.locator(".is-drop-target").count(), 0);
  assert.deepEqual(await frame.boundingBox(), geometry);
  await dataTransfer.dispose();
  console.log("PASS stable external target, child leave and one upload to photos");
}

export async function checkLastRow({ page, files }, shell) {
  const last = files.locator('[data-entry-row="Team 58"]');
  await last.scrollIntoViewIfNeeded();
  await settle(page);
  const box = await last.boundingBox();
  const clientX = box.x + 52, clientY = box.y + box.height - 3;
  assert.ok(await last.evaluate((row, point) => row.contains(document.elementFromPoint(...point)), [clientX, clientY]),
    "the last row clears the resize grip and footer");
  if (shell === "ios") {
    const menu = last.getByRole("button", { name: "Actions for Team 58", exact: true });
    await menu.tap();
    const panel = files.locator(".files-popover:popover-open");
    await panel.waitFor();
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "hidden" });
    assert.ok(await menu.evaluate((el) => el === document.activeElement));
  } else {
    const dataTransfer = await page.evaluateHandle(() => {
      const data = new DataTransfer();
      data.items.add(new File(["sample"], "probe.txt"));
      return data;
    });
    await last.dispatchEvent("dragover", { dataTransfer, clientX, clientY });
    const banner = files.locator(".drop-banner");
    await banner.waitFor();
    const hint = await banner.boundingBox();
    assert.ok(hint.y + hint.height < box.y, "upload preview does not cover the last folder");
    const toggle = await files.locator(".finder-rail-toggle").boundingBox();
    assert.ok(hint.x >= toggle.x + toggle.width, "upload preview clears the Mac window controls");
    await last.dispatchEvent("dragleave", { dataTransfer });
    await dataTransfer.dispose();
  }
  console.log("PASS", shell, "last row can be targeted after scrolling");
}
