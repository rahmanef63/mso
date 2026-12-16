import assert from "node:assert/strict";

async function observeFlight(page, phase) {
  // Observe a real compositor animation, without replacing the window store or its clock.
  const result = await page.waitForFunction((phase) => {
    const motion = document.getAnimations().find(a =>
      a.effect?.pseudoElement === `::view-transition-${phase}(mso-window)`);
    if (!motion) return false;
    const frames = motion.effect.getKeyframes();
    return { direction: motion.effect.getTiming().direction, clip: frames[Math.floor(frames.length / 2)].clipPath };
  }, phase, { timeout: 4000 });
  const { direction, clip } = await result.jsonValue();
  assert.equal(direction, phase === "old" ? "normal" : "reverse");
  assert.match(clip, /^polygon/);
}

async function settled(page) {
  await page.waitForFunction(() => !document.querySelector("[data-dock-motion], [data-genie]"));
  assert.equal(await page.evaluate(() => document.getAnimations()
    .some(a => a.effect?.pseudoElement?.includes("mso-window"))), false);
}

export async function runMotionChecks({ check, openSeededPage }) {
  for (const [desktop, dockPosition] of [["macos", "bottom"], ["macos", "left"], ["macos", "right"], ["windows", "bottom"]]) {
    await check(`Genie restores the same window on ${desktop} ${dockPosition}`, async () => {
      const page = await openSeededPage({ desktop, dockPosition });
      try {
        if (desktop === "macos") await page.locator(`[data-dock-position="${dockPosition}"]`).waitFor();
        await page.locator('.desktop-icon-tile[data-app="files"]').dblclick();
        const frame = page.locator('.win-frame[data-win-app="files"]');
        await frame.locator(".win-body").waitFor();
        const id = await frame.getAttribute("data-win-id");
        const minimize = frame.getByRole("button", { name: /^Minimize / });
        const restore = page.locator(desktop === "macos" ? `[data-dock-windows~="${id}"]` : '[data-taskbar-app="files"]');
        await minimize.click();
        await observeFlight(page, "old");
        if (dockPosition !== "left") await settled(page);
        assert.equal(await frame.isHidden(), true);
        await restore.click();
        await observeFlight(page, "new");
        await settled(page);
        assert.equal(await frame.getAttribute("data-win-id"), id);
        assert.equal(await frame.isVisible(), true);

        if (desktop === "windows") await page.emulateMedia({ reducedMotion: "reduce" });
        else await page.evaluate(() => { document.documentElement.dataset.reducedMotion = "true"; });
        await minimize.click();
        await frame.waitFor({ state: "hidden" });
        assert.equal(await page.locator("[data-dock-motion]").count(), 0);
        await restore.click();
        await frame.waitFor();
        assert.equal(await page.locator("[data-dock-motion]").count(), 0);
      } finally {
        await page.close();
      }
    });
  }

  await check("Auto-hidden Dock receives the window and a resize clears the flight", async () => {
    const page = await openSeededPage({ dockVisibility: "auto" });
    try {
      await page.locator('[data-dock-hidden="true"]').waitFor();
      await page.locator('.desktop-icon-tile[data-app="files"]').dblclick();
      const frame = page.locator('.win-frame[data-win-app="files"]');
      await frame.getByRole("button", { name: /^Minimize / }).click();
      await observeFlight(page, "old");
      await page.setViewportSize({ width: 1210, height: 800 });
      await settled(page);
      assert.equal(await frame.isHidden(), true);
      await page.mouse.move(600, 798);
      await page.locator("[data-dock-windows]").click();
      await settled(page);
      assert.equal(await frame.isVisible(), true);
    } finally {
      await page.close();
    }
  });
}
