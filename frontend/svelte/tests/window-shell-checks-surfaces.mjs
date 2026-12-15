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
        await page.route("**/api/v1/sys/processes", (route) => route.fulfill({ json: [] }));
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
}
