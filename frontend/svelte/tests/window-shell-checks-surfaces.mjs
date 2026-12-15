import assert from "node:assert/strict";

const profiles = ["macos", "windows", "ios", "android", "dashboard"];

export async function runSurfaceChecks({ check, browser, base }) {
  for (const profile of profiles) {
    await check(`${profile} feature toolbar adapts to its own width`, async () => {
      const mobile = profile === "ios" || profile === "android";
      const page = await browser.newPage({
        viewport: { width: mobile ? 375 : 1280, height: 800 },
        hasTouch: mobile,
        isMobile: mobile,
        colorScheme: profile === "windows" || profile === "ios" ? "dark" : "light",
        reducedMotion: "reduce",
      });
      const errors = [];
      page.on("pageerror", (err) => errors.push(err.message));
      try {
        await page.addInitScript((override) => {
          localStorage.setItem("mso:onboarding:v1", "done");
          localStorage.setItem("sv:shell", JSON.stringify({ desktop: "macos", mobile: "ios", override }));
        }, profile);
        await page.route("**/api/v1/sys/processes", (route) => route.fulfill({
          json: [{ pid: 101, name: "fixture", status: "running", cpu: 1, mem: 2 }],
        }));
        await page.goto(`${base}/processes`);
        const frame = page.locator(`[data-chrome="${profile}"][data-win-app="processes"]`);
        const search = frame.locator('input[type="search"]');
        await search.waitFor({ state: "visible", timeout: 20_000 });
        // Resize just the window to exercise a narrow app on a wide desktop.
        if (!mobile) await frame.evaluate((el) => { el.style.width = "312px"; });

        const sizes = await frame.evaluate((el) => {
          const body = el.querySelector(".win-body");
          const header = body.querySelector(".feature-header");
          const field = header.querySelector('input[type="search"]').getBoundingClientRect();
          const button = header.querySelector("button").getBoundingClientRect();
          return {
            container: getComputedStyle(body).containerName,
            overflow: body.scrollWidth - body.clientWidth,
            secondRow: field.bottom <= button.top,
            fieldHeight: field.height,
            buttonHeight: button.height,
          };
        });
        assert.equal(sizes.container, "feature");
        assert.ok(sizes.overflow <= 1, `${profile} overflows by ${sizes.overflow}px`);
        assert.ok(sizes.secondRow, "actions need their own row below the narrow search field");
        if (mobile) {
          const target = profile === "ios" ? 44 : 48;
          assert.ok(Math.min(sizes.fieldHeight, sizes.buttonHeight) >= target);
        }
        await search.fill("absent-process");
        await frame.getByRole("button", { name: "Clear filters" }).click();
        assert.equal(await search.inputValue(), "");
        assert.ok(await search.evaluate((el) => document.activeElement === el));
        if (profile === "dashboard") {
          const rect = await search.boundingBox();
          assert.ok(rect.y > 0 && rect.y + rect.height < 800, "application opens above the fold");
          await search.fill("fixture");
          await page.locator(".dash-crumb-home").click();
          await page.getByRole("button", { name: "Restore Processes" }).click();
          assert.equal(await search.inputValue(), "fixture");
        }
        if (profile === "macos") {
          await page.getByRole("button", { name: "Controls", exact: true }).click();
          const group = page.getByRole("radiogroup", { name: "Theme mode" });
          await group.locator('[aria-checked="true"]').focus();
          await page.keyboard.press("Home");
          await page.keyboard.press("ArrowRight");
          const focused = group.locator('[role="radio"]:focus');
          assert.equal(await focused.innerText(), "Dark");
          assert.equal(await focused.getAttribute("aria-checked"), "true");
        }
        assert.deepEqual(errors, []);
      } finally {
        await page.close();
      }
    });
  }

  await check("changing a device role requires confirmation", async () => {
    const page = await browser.newPage();
    const writes = [];
    try {
      const device = { label: "Second device", approvedAt: 1_700_000_000_000, role: "viewer" };
      await page.route("**/api/auth/devices", (route) => {
        if (route.request().method() === "POST") {
          const payload = route.request().postDataJSON();
          writes.push(payload);
          device.role = payload.role;
        }
        return route.fulfill({ json: { approved: { second: device }, pending: {} } });
      });
      await page.goto(`${base}/devices`);
      const panel = page.locator('[data-win-app="devices"]');
      const role = panel.locator("#approved-role-second");
      await role.selectOption("owner");
      await panel.getByRole("button", { name: "Cancel", exact: true }).click();
      assert.equal(await role.inputValue(), "viewer");
      assert.equal(writes.length, 0);
      await role.selectOption("operator");
      await panel.getByRole("button", { name: "Change to operator" }).click();
      await panel.getByText("Device role updated.").waitFor();
      assert.deepEqual(writes, [{ deviceId: "second", action: "set_role", role: "operator" }]);
    } finally {
      await page.close();
    }
  });

  await check("clipboard clear supports cancellation on a phone", async () => {
    const page = await browser.newPage({ viewport: { width: 375, height: 800 }, hasTouch: true });
    try {
      await page.goto(`${base}/clipboard`);
      const panel = page.locator('[data-win-app="clipboard"]');
      const button = (name) => panel.getByRole("button", { name, exact: true });
      await panel.locator("#clipboard-snippet-input").fill("Fixture text");
      await button("Add snippet").click();
      await button("Clear all").click();
      await button("Cancel").click();
      await panel.getByText("Fixture text", { exact: true }).waitFor();
      await button("Clear all").click();
      await button("Confirm clear all (1)").click();
      await panel.getByText("Cleared all clipboard snippets.").waitFor();
      assert.equal(await panel.getByText("Fixture text").count(), 0);
    } finally {
      await page.close();
    }
  });
}
