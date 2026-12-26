import assert from "node:assert/strict";

// Exercise both the logout path and replacements discovered during a monitor refresh.
// Keep the original shell mounted. A failed logout must leave the controls usable.
export async function checkAndroidSession(page, base, capture = async () => {}) {
  let device = { authenticated: true, deviceId: "fixture-owner-0001", deviceLabel: "First owner", role: "owner" };
  let attempts = 0;
  const shade = page.locator(".android-shade");
  const trigger = page.locator(".android-shade-trigger");
  const signOut = page.locator(".android-shade-signout");
  const drawer = page.locator(".android-drawer-trigger");
  const search = page.locator(".android-drawer-search");
  await page.route(base + "/api/auth/me", route => route.fulfill({ json: device }));
  await page.route(base + "/api/auth/logout", route => {
    assert.equal(route.request().method(), "POST");
    if (++attempts === 1) return route.fulfill({ status: 503, json: { error: "Unavailable" } });
    device = { ...device, deviceId: "fixture-owner-0002", deviceLabel: "Second owner" };
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto(base);
  await drawer.tap();
  await search.fill("clipboard");
  await page.locator(".android-drawer-cell").filter({ hasText: "Clipboard" }).tap();
  const field = page.locator("#clipboard-snippet-input");
  await field.fill("Local unsaved note");
  await trigger.tap();
  await signOut.tap();
  await page.waitForFunction(() => document.body.textContent.includes("Sign-out failed"));
  assert.ok(await signOut.isEnabled(), "failed sign out leaves retry available");
  await capture("retry");
  await signOut.tap();
  await field.waitFor({ state: "detached" });
  await page.locator('.monitor-widget[data-monitor-state="ready"]').waitFor();
  await drawer.waitFor();
  await capture("switched");
  assert.equal(attempts, 2);
  assert.equal(await trigger.getAttribute("aria-expanded"), "false", "shade must close on owner replacement");
  assert.equal(await shade.count(), 0);
  await drawer.tap();
  assert.equal(await search.inputValue(), "", "clear the previous owner's app filter");
  await search.fill("clipboard");
  await page.locator(".android-drawer-cell").filter({ hasText: "Clipboard" }).tap();
  assert.equal(await field.inputValue(), "", "clear the previous owner's draft");
  await page.locator(".mab-close").tap();
  await field.waitFor({ state: "detached" });

  // Start a refresh, open the overlay, and only then release the session response.
  for (const transition of ["same", "device", "role"]) {
    const held = Promise.withResolvers();
    const requested = page.waitForRequest(base + "/api/auth/me");
    await page.route(base + "/api/auth/me", async route => {
      await held.promise;
      await route.fulfill({ json: device });
    }, { times: 1 });
    await page.locator(".monitor-widget .refresh-btn").tap();
    await requested;
    try {
      // A previous snapshot keeps the monitor ready throughout a refresh.
      // Wait for its busy cycle to complete before checking the new session.
      await page.locator('.monitor-widget[aria-busy="true"]').waitFor();
      await drawer.tap();
      await search.fill("history");
      if (transition === "device") device = { ...device, deviceId: "fixture-owner-0003" };
      if (transition === "role") device = { ...device, role: "viewer" };
    } finally {
      held.resolve();
    }
    await page.locator('.monitor-widget[data-monitor-state="ready"][aria-busy="false"]').waitFor();
    await capture(transition);
    if (transition === "same") {
      assert.equal(await search.inputValue(), "history", "same session refresh preserves search");
      await page.keyboard.press("Escape");
    } else {
      assert.equal(await search.count(), 0, transition + " change must dismiss the drawer");
      await drawer.tap();
      assert.equal(await search.inputValue(), "");
      await page.keyboard.press("Escape");
    }
  }
}


// Browser focus alone is insufficient. The focused control must remain on screen after rotation.
export async function checkPhoneControlCenter(page, base) {
  await page.goto(base);
  const trigger = page.locator(".ios-cc-trigger");
  const dialog = page.locator(".cc-dialog");
  const first = dialog.locator('[title="Refresh host status"]');
  const select = dialog.locator("#cc-chrome-select");
  await trigger.focus();
  await page.keyboard.press("Enter");
  await dialog.waitFor();
  await page.waitForFunction(() => document.activeElement?.closest(".cc-dialog"));
  await first.focus();
  await page.keyboard.press("Shift+Tab");
  assert.ok(await select.evaluate(node => node === document.activeElement), "wrap to the last control");
  await page.keyboard.press("Tab");
  assert.ok(await first.evaluate(node => node === document.activeElement), "wrap to Refresh");
  const account = dialog.locator("summary");
  await account.focus();
  await page.keyboard.press("Enter");
  await dialog.locator(".cc-account[open] button").waitFor();
  await page.keyboard.press("Enter");
  await select.focus();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { left: 44, right: 44, top: 0, bottom: 21 } });
  await page.setViewportSize({ width: 568, height: 320 });
  await page.waitForFunction(() => {
    const field = document.getElementById("cc-chrome-select");
    if (!field || field !== document.activeElement || innerHeight !== 320) return false;
    const r = field.getBoundingClientRect();
    return field.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  });
  const bounds = await dialog.boundingBox();
  assert.ok(bounds && bounds.x >= 44 && bounds.x + bounds.width <= 524 && bounds.y + bounds.height <= 299);
  assert.ok(await dialog.evaluate(node =>
    node.clientWidth === node.scrollWidth &&
    [...node.querySelectorAll("button, summary, select, [role=slider]")].every(control => {
      const r = control.getBoundingClientRect();
      return r.height === 0 || (r.height >= 44 && r.width >= 44);
    })
  ), "all visible actions should be at least 44px");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  assert.ok(await trigger.evaluate(node => node === document.activeElement));
  await trigger.tap();
  await dialog.getByRole("button", { name: "Theme presets" }).tap();
  await page.locator("dialog[data-theme-quick-picker][open]").waitFor();
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.activeElement?.matches(".ios-cc-trigger"));
  await cdp.detach();
}
