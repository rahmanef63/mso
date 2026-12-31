import assert from "node:assert/strict";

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
