import assert from "node:assert/strict";

export async function checkRejectedFolderNames(dialog, input, writes) {
  const submit = dialog.locator("button[type=submit]");
  const alert = dialog.getByRole("alert");
  for (const name of ["../docs", " docs ", "file.txt"]) {
    await input.fill(name);
    assert.equal(await submit.isEnabled(), true);
    await input.press("Enter");
    await alert.waitFor();
    if (name !== "../docs") assert.match(await alert.innerText(), /already exists/i);
    assert.equal(await input.getAttribute("aria-invalid"), "true");
    assert.ok(await input.evaluate((node) => node === document.activeElement));
    assert.equal(await input.inputValue(), name);
    assert.equal(await submit.isDisabled(), true);
    assert.equal(writes.length, 0);
  }
  await input.fill("Reports");
  assert.equal(await submit.isEnabled(), true);
  assert.equal(await alert.isVisible(), false);
  assert.equal(await input.getAttribute("aria-invalid"), "false");
}
