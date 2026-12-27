import assert from "node:assert/strict";

export async function openViaPalette(page, query, optionText) {
  await page.keyboard.press("Control+k");
  const input = page.locator("#shell-command-input");
  await input.waitFor({ timeout: 10000 });
  await input.fill(query);
  await page.locator("#shell-command-listbox button", { hasText: optionText }).first().click();
}

export async function assertCreditAndNoAside(root) {
  assert.equal(await root.locator("aside").count(), 0, "catalog must not render any sidebar <aside>");
  const credit = root.locator('[data-jellykit-credit="true"]');
  await credit.waitFor({ timeout: 10000 });
  const text = await credit.innerText();
  assert.ok(text.includes("Jellykit by Abhinav Jha"), `missing credit label: ${text}`);
  assert.ok(!text.includes("X-Frame-Options"), "footer should stay concise without XFO header jargon");
  assert.ok(!text.includes("Snapshot"), "footer should stay concise without snapshot jargon");
  const aboutHref = await credit.locator('a[href="https://jellykit.site/about/"]').getAttribute("rel");
  const devHref = await credit.locator('a[href="https://x.com/AbhinavXJ"]').getAttribute("rel");
  assert.equal(aboutHref, "noopener noreferrer");
  assert.equal(devHref, "noopener noreferrer");
}

// Check identity, query, selection and the browser history stack, without contacting Jellykit.
export async function checkJellykitHistory({ page, errors, jellykitReqs }, base) {
  try {
    await page.goto(`${base}/jellykit`);
    const active = page.locator('[data-win-app="jellykit"][data-focused="true"]');
    await active.locator('[data-jellykit-view="hub"]').waitFor();
    await openViaPalette(page, "Jellykit: Data", "Jellykit: Data Tools");
    const data = active.locator('[data-jellykit-view="data"]');
    await data.locator("input").fill("csv");
    await data.locator('button[aria-pressed]').first().click();
    const original = await active.getAttribute("data-win-id");
    assert.ok(original);
    await openViaPalette(page, "Jellykit: Text", "Jellykit: Text Tools");
    await active.locator('[data-jellykit-view="text"]').waitFor();
    const depth = await page.evaluate(() => history.length);
    await page.goBack();
    await data.waitFor();
    assert.equal(await active.getAttribute("data-win-id"), original);
    assert.equal(await data.locator("input").inputValue(), "csv");
    assert.equal(await data.locator('button[aria-pressed="true"]').count(), 1);
    await page.goForward();
    await active.locator('[data-jellykit-view="text"]').waitFor();
    assert.equal(await page.evaluate(() => history.length), depth);
    assert.equal(await page.locator('[data-win-app="jellykit"]').count(), 3);
    await openViaPalette(page, "Jellykit: Data", "Jellykit: Data Tools");
    await data.waitFor();
    assert.notEqual(await active.getAttribute("data-win-id"), original);
    await page.goBack();
    await active.locator('[data-jellykit-view="text"]').waitFor();
    await page.goBack();
    await data.waitFor();
    assert.equal(await active.getAttribute("data-win-id"), original);
    await data.getByRole("button", { name: "All categories" }).click();
    await page.waitForURL("**/jellykit");
    await active.locator('[data-jk-cat="text"]').click();
    await page.waitForURL("**/jellykit/text");
    await page.goBack();
    await active.locator('[data-jellykit-view="hub"]').waitFor();
    await page.goBack();
    await data.waitFor();
    assert.equal(await active.getAttribute("data-win-id"), original);
    assert.equal(await data.locator("input").inputValue(), "csv");
    assert.deepEqual(jellykitReqs, []);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}
