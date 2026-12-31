import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { seed } from "./window-shell-fixtures.mjs";

const files = '.win-frame[data-win-app="files"]';
const active = files + '[data-focused="true"]';
const search = ".folder-search input";

function folders(route) {
  const requested = new URL(route.request().url()).searchParams.get("path");
  const path = requested?.startsWith("/") ? requested : "/demo/B";
  return route.fulfill({ json: {
    path, parent: path === "/demo" ? null : "/demo",
    roots: [{ path: "/demo", label: "demo" }],
    entries: [{ name: "sample.txt", kind: "file", ext: "txt", size: 10, mtime: 1_700_000_000_000 }],
  } });
}

async function expectFolder(page, path, id) {
  await expect(page).toHaveURL(url => url.pathname === "/files" + path);
  const frame = page.locator(active);
  await expect(frame.locator(".files-shell")).toHaveAttribute("data-drop-dir", path);
  await expect(frame).toHaveAttribute("data-win-id", id ?? /.+/);
  return frame.getAttribute("data-win-id");
}

async function independentSearch(page, shell, original) {
  const focused = page.locator(active);
  await focused.locator(search).fill("sample");
  const launcher = page.locator(shell === "macos" ? ".app-dock" : ".tb-apps")
    .getByRole("button", { name: /^Open Files(?:,|$)/ });
  await launcher.click({ button: "right" });
  await page.getByRole("menuitem", { name: "New Files Window", exact: true }).click();
  const second = await expectFolder(page, "/demo/B");
  assert.notEqual(second, original);
  await expect(page.locator(files)).toHaveCount(2);
  await expect(focused.locator(search)).toHaveValue("");
  await focused.locator(search).fill("other");
  await expect(focused.locator(search)).toHaveValue("other");

  const background = page.locator(files + '[data-focused="false"]');
  await expect(background).toHaveAttribute("data-win-id", original);
  await expect(background.locator(search)).toHaveValue("sample");
  await focused.locator("button.win-close").click();
  await expect(page.locator(files)).toHaveCount(1);
  await expectFolder(page, "/demo/A", original);
  await expect(focused.locator(search)).toHaveValue("sample");
}

async function backAfterSwitch(page, original) {
  const bar = page.locator(".mobile-app-bar:visible");
  const back = bar.locator(".mab-back");
  await expect(back).toHaveAccessibleName("Back to demo");
  await bar.locator(".mab-ai").tap();
  await expect(page).toHaveURL(url => url.pathname === "/assistant");
  await expect(back).toHaveAccessibleName("Back to Home");
  await bar.locator(".mab-close").tap();
  await expectFolder(page, "/demo/A", original);
  await expect(back).toHaveAccessibleName("Back to demo");
  await back.tap();
  await expectFolder(page, "/demo", original);
  await expect(back).toHaveAccessibleName("Back to Home");
}

export async function runWindowOwnershipChecks({ check, browser, base }) {
  for (const shell of ["macos", "windows", "ios", "android"]) {
    const mobile = shell === "ios" || shell === "android";
    await check(shell + " Files keeps " + (mobile ? "Back scoped after app switch" : "queries per window"), async () => {
      const viewport = mobile ? { width: 402, height: 874 } : { width: 1512, height: 982 };
      const page = await browser.newPage({ viewport, hasTouch: mobile, reducedMotion: "reduce" });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      try {
        await seed(page, { override: shell });
        await page.route("**/api/v1/fs/list**", folders);
        await page.goto(base + "/files/demo/A");
        await expect(page.locator("main[data-shell]")).toHaveAttribute("data-shell", shell);
        const original = await expectFolder(page, "/demo/A");
        if (mobile) await backAfterSwitch(page, original);
        else await independentSearch(page, shell, original);
        assert.deepEqual(errors, []);
      } finally {
        await page.close();
      }
    });
  }
}
