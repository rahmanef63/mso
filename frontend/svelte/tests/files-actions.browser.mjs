import assert from "node:assert/strict";
import { checkDualDirectory, checkFinderModes } from "./files-dual-directory.mjs";
import { checkRejectedFolderNames } from "./files-folder-validation.mjs";
import { checkTouchSelection, checkTouchSplit } from "./files-touch-selection.mjs";
import { startFixture } from "./window-shell-files-windows-fixtures.mjs";
import { checkTouchActions } from "./files-touch-actions.mjs";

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
    if (profile === "macos") await checkDualDirectory(page, files);
    if (profile === "macos") await checkFinderModes(files);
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
        assert.deepEqual([modal.width, modal.height], [390, 459]);
        assert.equal((await dialog.locator(".sheet-grip").boundingBox()).height, 44);
        assert.ok(Math.abs(modal.y + modal.height - screen.height) <= 1);
      }
      if (profile === "macos") {
        assert.deepEqual([modal.width, modal.height], [390, 318]);
        assert.equal((await dialog.locator("footer").boundingBox()).height, 56);
      }
      assert.ok(await input.evaluate((node) => document.activeElement === node));
    };
    await page.evaluate(() => document.fonts.ready);
    const start = await position();
    await open();
    assert.deepEqual(await position(), start);
    await checkRejectedFolderNames(dialog, input, writes);
    assert.deepEqual(await position(), start);
    await input.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.ok(await trigger.evaluate((node) => document.activeElement === node));
    assert.deepEqual(await position(), start);
    await open();
    await input.fill("Reports");
    if (shell === "ios") {
      await dialog.getByRole("button", { name: "Expand sheet" }).tap();
      assert.equal((await dialog.boundingBox()).height, page.viewportSize().height - 62);
      const grip = await dialog.getByRole("button", { name: "Collapse sheet" }).boundingBox();
      await page.mouse.move(grip.x + 15, grip.y + 15);
      await page.mouse.down();
      await page.mouse.move(grip.x + 15, grip.y + 100, { steps: 5 });
      await page.mouse.up();
      assert.equal((await dialog.boundingBox()).height, 459);
      assert.equal(await input.inputValue(), "Reports");
    }
    await input.press("Enter");
    await dialog.getByText(/write permission/i).waitFor();
    assert.ok(await dialog.locator("button[type=submit]").isEnabled(), "retry after a temporary permission failure");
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
    if (shell === "ios") {
      assert.equal(await check.count(), 0);
      await button("Select").click();
      const mark = await check.boundingBox();
      assert.deepEqual([mark.width, mark.height], [22, 22]);
    }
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
      const finderSearch = await files.getByRole("searchbox").boundingBox();
      // The wide search field aligns with its 36px peers. Compact actions are 24px.
      assert.deepEqual([finderSearch.width, finderSearch.height], [130, 36]);
    } else {
      const target = shell === "android" ? 48 : 44;
      assert.ok(hit.width >= target && hit.height >= target);
    }
    await label.click({ position: { x: 4, y: 4 } });
    assert.ok(await check.isChecked());
    if (shell === "ios") await checkTouchSelection(page, files);
    await button("Clear").click();
    assert.equal(await check.isChecked(), false);
    if (shell === "ios") {
      await files.locator('[data-entry-open="file.txt"]').click();
      assert.ok(await check.isChecked());
      await button("Done").click();
      assert.equal(await check.count(), 0);
      assert.equal(await files.locator("[data-batch-bar]").count(), 0);
    }

    const menu = button("Actions for file.txt");
    if (shell === "ios") {
      const phoneSize = page.viewportSize();
      await checkTouchActions(page, files, menu, false);
      await page.setViewportSize({ width: 1210, height: 834 });
      await files.locator(".files-sidebar").waitFor();
      await checkTouchActions(page, files, menu, true);
      await checkTouchSplit(page, files);
      await checkFinderModes(files, true);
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
    if (profile === "macos") assert.equal((await files.getByRole("searchbox").boundingBox()).height, 24);
    await files.getByRole("searchbox").fill("missing");
    if (shell === "ios") {
      const message = files.locator(".folder-empty [role=status]");
      await message.getByRole("heading", { name: "No results" }).waitFor();
      assert.equal(await files.locator(".files-compact-footer").isVisible(), false, "unfiltered totals do not describe the search result");
      const text = await message.boundingBox();
      const pane = await files.locator(".files-main").boundingBox();
      const reset = await button("Clear filters").boundingBox();
      assert.ok(Math.abs(text.x + text.width / 2 - (pane.x + pane.width / 2)) <= 1);
      assert.ok(Math.abs(text.y + text.height / 2 - (pane.y + pane.height / 2)) < pane.height * .15);
      assert.ok(reset.height >= 44 && reset.x < text.x + text.width / 2 && reset.y > pane.y + pane.height * .75);
    }
    await button("Clear filters").click();
    await files.getByRole("searchbox").fill("missing");
    await button("Clear filters").press("Enter");
    assert.ok(await files.getByRole("searchbox").evaluate((el) => document.activeElement === el && !el.value));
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
