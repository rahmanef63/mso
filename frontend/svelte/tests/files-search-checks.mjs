import assert from "node:assert/strict";
import { touchTarget } from "./files-touch-geometry.mjs";

export async function checkTabletSearch(t, shell, box) {
  const actions = shell.getByRole("button", { name: "Actions", exact: true });
  await actions.focus();
  await actions.press("Control+f");
  assert.ok(await box.evaluate((el) => document.activeElement === el));
  await box.press("Escape");
  await t.page.waitForFunction(() => document.activeElement?.matches('.files-tools button[aria-label="Actions"]'));
  await box.fill("photos");
  const picker = shell.locator("select.folder-type");
  const typeBox = await picker.boundingBox();
  await picker.focus();
  assert.deepEqual(await picker.boundingBox(), typeBox);
  await box.focus();
}

export async function checkPhoneSearch(t) {
  const box = t.files.getByRole("searchbox");
  const type = t.files.locator("select.folder-type");
  await type.selectOption("dir");
  await box.tap();
  await box.fill("photos");
  await t.files.getByRole("button", { name: "Clear search" }).tap();
  assert.equal(await box.inputValue(), "");
  assert.ok(await box.evaluate((el) => el === document.activeElement));
  await box.fill("docs");
  await t.files.getByRole("button", { name: "Cancel search" }).tap();
  assert.equal(await box.inputValue(), "");
  assert.equal(await type.inputValue(), "dir");
  assert.equal(await box.evaluate((el) => el === document.activeElement), false);
  await type.selectOption("all");
}

export async function checkSplitSearch(page, files, pane, primary, docs) {
  const searchPrimary = files.getByRole("searchbox", { name: "Search primary folder · Home" });
  await searchPrimary.focus();
  const cancel = await touchTarget(files.getByRole("button", { name: "Cancel search" }));
  const assistant = await page.locator(".ios-sheet-stage > .mobile-app-bar .mab-ai").boundingBox();
  assert.ok(cancel.x + cancel.width <= assistant.x, "expanded search leaves the shell controls clear");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 844 });
  const showSecondary = files.getByRole("button", { name: "Show secondary folder" });
  await showSecondary.tap();
  await primary.waitFor({ state: "hidden" });
  assert.equal(await searchPrimary.getAttribute("placeholder"), "Search primary");
  await searchPrimary.focus();
  await primary.waitFor({ state: "visible" });
  await page.keyboard.press("Escape");
  await showSecondary.tap();
  await docs.waitFor();
  await pane.getByRole("button", { name: "Close split pane" }).tap();
  await pane.waitFor({ state: "detached" });
  assert.equal(await files.getByRole("searchbox", { name: "Search Home" }).getAttribute("placeholder"), "Search");
}
