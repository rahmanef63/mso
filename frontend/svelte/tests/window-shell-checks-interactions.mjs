import assert from "node:assert/strict";

async function assertSelection(page) {
  const result = await page.locator("#shell-command-input").evaluate((input) => {
    const option = document.getElementById(input.getAttribute("aria-activedescendant"));
    const list = document.getElementById(input.getAttribute("aria-controls"));
    if (!option || !list || document.activeElement !== input) return false;
    const row = option.getBoundingClientRect();
    const view = list.getBoundingClientRect();
    return option.getAttribute("aria-selected") === "true"
      && row.top >= view.top - 1 && row.bottom <= view.bottom + 1;
  });
  assert.ok(result, "selected command is in view with focus on search");
}

async function drag(page, handle, x, y) {
  const start = await handle.boundingBox();
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 4 });
  await page.locator(".win-frame.interacting").waitFor({ timeout: 3000 });
}

export async function runInteractionChecks({ check, openSeededPage }) {
  await check("macOS keeps account actions in MSO and returns focus on Escape", async () => {
    const page = await openSeededPage();
    try {
      const bar = page.locator(".macos-menubar");
      const trigger = bar.getByRole("menuitem", { name: "MSO menu", exact: true });
      await trigger.press("Enter");
      const menu = bar.getByRole("menu", { name: "MSO", exact: true });
      await menu.waitFor();
      await page.keyboard.press("End");
      const signOut = menu.getByRole("menuitem", { name: "Sign out", exact: true });
      assert.ok(await signOut.evaluate((button) => button === document.activeElement));
      await page.keyboard.press("Escape");
      await menu.waitFor({ state: "detached" });
      assert.ok(await trigger.evaluate((button) => button === document.activeElement));
      assert.equal(await bar.locator(".menubar-right .status-signout-btn").count(), 0);
    } finally {
      await page.close();
    }
  });

  await check("Escape cancels a pending search and a held shortcut opens only once", async () => {
    const page = await openSeededPage();
    try {
      // No network turn between open, cancel and a fresh invocation.
      await page.evaluate(() => {
        for (const key of ["k", "Escape", "k"]) {
          window.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey: key === "k", cancelable: true }));
        }
      });
      const input = page.locator("#shell-command-input");
      await input.waitFor({ timeout: 5000 });
      await input.dispatchEvent("keydown", { key: "k", ctrlKey: true, repeat: true });
      assert.ok(await input.isVisible());
      await input.press("Escape");
      await input.waitFor({ state: "detached" });
    } finally {
      await page.close();
    }
  });

  await check("command search keeps its active row visible and supports quick recovery", async () => {
    const page = await openSeededPage();
    try {
      const trigger = page.locator(".macos-menubar").getByLabel("Commands", { exact: true });
      await trigger.click();
      const input = page.locator("#shell-command-input");
      await input.waitFor();
      await page.keyboard.press("ArrowUp");
      await assertSelection(page);
      assert.equal(await input.getAttribute("aria-activedescendant"), "cmd-opt-sign-out");
      await page.keyboard.press("ArrowDown");
      await assertSelection(page);
      for (let i = 0; i < 24; i++) await page.keyboard.press("ArrowDown");
      await assertSelection(page);
      await input.fill("open files");
      await assertSelection(page);
      await input.press("Tab");
      assert.equal(await page.locator(":focus").getAttribute("aria-label"), "Clear");
      await page.keyboard.press("Enter");
      await assertSelection(page);
      assert.equal(await input.inputValue(), "");
      await page.keyboard.press("Escape");
      assert.ok(await trigger.evaluate((el) => el === document.activeElement));
      await page.keyboard.press("Control+k");
      await input.fill("open files");
      await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
      await input.dispatchEvent("keydown", { key: "Enter", repeat: true });
      assert.equal(await page.locator('[data-win-app="files"]').count(), 0);
      await input.press("Enter");
      await page.locator('[data-win-app="files"]').waitFor();
      assert.equal(await page.locator('[data-win-app="files"]').count(), 1);
    } finally {
      await page.close();
    }
  });

  for (const desktop of ["macos", "windows"]) {
    await check(`${desktop} only commits a window gesture on the initiating pointer's release`, async () => {
      const page = await openSeededPage({ desktop, path: "/devices" });
      try {
        await page.emulateMedia({ reducedMotion: "reduce" });
        const frame = page.locator('[data-win-app="devices"]');
        const title = frame.locator(".win-bar");
        const corner = frame.locator('[data-resize-dir="se"]');
        // The title bar shrinks to the sidebar once Devices loads its split layout.
        const split = frame.locator(".access-layout.split");
        await split.waitFor();
        await title.waitFor();
        const original = await frame.boundingBox();
        for (const dir of ["nw", "n", "ne"]) {
          const grip = frame.locator(`[data-resize-dir="${dir}"]`);
          assert.ok(await grip.evaluate((el) => {
            const r = el.getBoundingClientRect();
            return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el;
          }), `${desktop} ${dir} grip is above the title bar`);
        }
        await drag(page, title, 3, 350);
        const snap = page.locator('[data-snap-zone="left"]');
        await snap.waitFor();
        await title.dispatchEvent("pointerup", { pointerId: 888, clientX: 3, clientY: 350 });
        assert.ok(await snap.isVisible());
        await title.dispatchEvent("pointercancel", { pointerId: 1 });
        await page.mouse.up();
        assert.equal(await snap.count(), 0);
        assert.deepEqual(await frame.boundingBox(), original);

        await drag(page, corner, original.x + 390, original.y + 320);
        await page.keyboard.press("Escape");
        await page.mouse.up();
        assert.deepEqual(await frame.boundingBox(), original);
        await drag(page, corner, original.x + 390, original.y + 320);
        await page.mouse.up();
        const resized = await frame.boundingBox();
        assert.ok(resized.width < original.width && resized.height < original.height);

        await title.dblclick();
        assert.equal(await frame.getAttribute("data-maximized"), "true");
        await split.waitFor();
        const maximized = await frame.boundingBox();
        await drag(page, title, 300, 245);
        await page.keyboard.press("Escape");
        await page.mouse.up();
        assert.deepEqual(await frame.boundingBox(), maximized);
        assert.equal(await frame.getAttribute("data-maximized"), "true");
        await title.dblclick();
        assert.deepEqual(await frame.boundingBox(), resized);

        await drag(page, title, 3, 350);
        await snap.waitFor();
        const proposed = await snap.boundingBox();
        await page.mouse.up();
        assert.deepEqual(await frame.boundingBox(), proposed);
      } finally {
        await page.close();
      }
    });
  }
}
