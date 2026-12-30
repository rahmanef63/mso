import assert from "node:assert/strict";
import { startFixture } from "./window-shell-files-windows-fixtures.mjs";

async function checkTouchActions(page, files, menu, pad) {
  const trigger = await menu.boundingBox();
  assert.ok(trigger.width >= 44 && trigger.height >= 44);
  await menu.tap();
  const panel = files.getByRole("group", { name: "Actions menu for file.txt" });
  await panel.waitFor();
  const box = await panel.boundingBox();
  assert.equal(box.width, 250);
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
  for (const row of geometry) assert.deepEqual(row, [pad ? 234 : 218, 44, 28, 20, pad ? 46 : 42]);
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

const fixture = await startFixture();
try {
  for (const profile of ["macos", "macos-touch", "windows", "dashboard", "ios", "android"]) {
    const shell = profile === "macos-touch" ? "macos" : profile;
    const phone = shell === "ios" || shell === "android";
    const page = await fixture.browser.newPage({
      viewport: phone ? { width: 390, height: 844 } : { width: 1366, height: 850 },
      hasTouch: phone || profile === "macos-touch",
      reducedMotion: "reduce", serviceWorkers: "block",
      colorScheme: shell === "windows" || shell === "android" ? "dark" : "light",
    });
    const errors = [];
    const writes = [];
    const entries = [
      { name: "docs", kind: "dir", size: 0 },
      { name: "file.txt", kind: "file", size: 127 },
    ];
    const root = "/home/fixture";
    const pending = Promise.withResolvers();
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript((override) => {
      localStorage.setItem("mso:onboarding:v1", "done");
      localStorage.setItem("sv:shell", JSON.stringify({ desktop: "macos", mobile: "ios", override }));
    }, shell);
    await page.route("**/api/v1/fs/list**", (route) => route.fulfill({
      json: { path: root, parent: null, roots: [{ label: "Home", path: root }], entries },
    }));
    await page.route("**/api/v1/fs/mkdir", async (route) => {
      writes.push(route.request().postDataJSON().path);
      if (writes.length === 1) return route.fulfill({ status: 403, json: {} });
      await pending.promise;
      entries.push({ name: "Reports", kind: "dir", size: 0 });
      return route.fulfill({ json: { kind: "dir" } });
    });
    await page.goto(fixture.base + "/files");
    const files = page.locator(`.workspace[data-chrome="${shell}"] [data-files-state="ready"]`).first();
    await files.waitFor({ timeout: 20000 });
    const button = (name) => files.getByRole("button", { name, exact: true });
    const panel = files.locator(".files-body");
    const position = async () => {
      const box = await panel.boundingBox();
      return [box.x, box.y, box.width];
    };
    const triggerName = shell === "windows" ? "New" : shell === "ios" ? "Actions" : "New folder";
    const trigger = button(triggerName);
    const dialog = files.getByRole("dialog", { name: "New folder" });
    const input = dialog.getByLabel("Folder name");
    const open = async () => {
      await trigger.press("Enter");
      if (triggerName !== "New folder") await button("New folder").press("Enter");
      await input.waitFor();
      const modal = await dialog.boundingBox();
      const screen = page.viewportSize();
      assert.ok(Math.abs(modal.x * 2 + modal.width - screen.width) <= 1, "shell rail must not offset a modal");
      if (shell === "ios") {
        assert.equal(modal.width, screen.width);
        assert.ok(Math.abs(modal.y + modal.height - screen.height) <= 1);
      }
      assert.ok(await input.evaluate((node) => document.activeElement === node));
    };
    await page.evaluate(() => document.fonts.ready);
    const start = await position();
    await open();
    assert.deepEqual(await position(), start);
    await input.fill("../docs");
    await input.press("Enter");
    await dialog.getByRole("alert").waitFor();
    assert.equal(writes.length, 0);
    assert.deepEqual(await position(), start);
    await input.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.ok(await trigger.evaluate((node) => document.activeElement === node));
    assert.deepEqual(await position(), start);
    await open();
    await input.fill("Reports");
    await input.press("Enter");
    await dialog.getByText(/write permission/i).waitFor();
    assert.equal(await input.inputValue(), "Reports");
    assert.deepEqual(await position(), start);
    await input.press("Enter");
    await dialog.locator("button[type=submit]:disabled").waitFor();
    await input.press("Enter");
    pending.resolve();
    await files.locator('[data-entry-open="Reports"]').waitFor();
    assert.deepEqual(writes, [root + "/Reports", root + "/Reports"]);
    assert.deepEqual(await position(), start);

    const check = files.getByRole("checkbox", { name: "Select file.txt" });
    const label = files.locator("label").filter({ has: page.getByRole("checkbox", { name: "Select file.txt" }) });
    const hit = await label.boundingBox();
    if (profile === "macos") {
      // Finder uses tightly spaced rows when the primary input is a precise pointer.
      const row = await files.locator('[data-entry-row="file.txt"]').boundingBox();
      assert.equal(row.height, 20);
      assert.equal(hit.height, row.height);
      assert.ok(hit.width >= 21 && hit.y === row.y);
      assert.equal((await files.locator(".finder-list-head").boundingBox()).height, 28);
      assert.equal((await files.locator(".files-sidebar").boundingBox()).width, 240);
      assert.equal((await files.getByRole("searchbox").boundingBox()).width, 130);
    } else {
      const target = shell === "android" ? 48 : 44;
      assert.ok(hit.width >= target && hit.height >= target);
    }
    await label.click({ position: { x: 4, y: 4 } });
    assert.ok(await check.isChecked());
    await button("Clear").click();
    assert.equal(await check.isChecked(), false);

    const menu = button("Actions for file.txt");
    if (shell === "ios") {
      const phoneSize = page.viewportSize();
      await checkTouchActions(page, files, menu, false);
      await page.setViewportSize({ width: 1210, height: 834 });
      await files.locator(".files-sidebar").waitFor();
      await checkTouchActions(page, files, menu, true);
      await page.setViewportSize(phoneSize);
      await files.locator(".files-sidebar").waitFor({ state: "hidden" });
    }
    await menu.press("Enter");
    await page.keyboard.press("End");
    assert.ok(await button("Delete").evaluate((node) => document.activeElement === node));
    await page.keyboard.press("Escape");
    assert.ok(await menu.evaluate((node) => document.activeElement === node));
    await menu.click();
    await button("Rename").click();
    await files.getByLabel("Rename file.txt").press("Escape");
    assert.ok(await menu.evaluate((node) => document.activeElement === node));
    await menu.click();
    await button("Delete").click();
    await button("Confirm delete").waitFor();
    await button("Cancel").click();
    assert.ok(await menu.evaluate((node) => document.activeElement === node));

    if (!phone) await files.evaluate((el) => { el.style.width = "420px"; });
    await files.getByRole("searchbox").fill("missing");
    await button("Clear filters").click();
    await files.getByLabel("Filter by file type").selectOption("dir");
    assert.equal(await files.locator("[data-entry-open]").count(), 2);
    if (phone) await button("Actions").click();
    await button("Copy path").click();
    assert.ok(await files.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`PASS Files ${profile} creation, focus, validation, permission, retry, row actions and filters`);
  }
} finally {
  await fixture.stop();
}
