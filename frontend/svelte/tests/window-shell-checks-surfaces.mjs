import assert from "node:assert/strict";
import { checkDashboardWindows } from "./window-shell-checks-dashboard.mjs";

const profiles = ["macos", "windows", "ios", "android", "dashboard"];

export async function runSurfaceChecks({ check, browser, base }) {
  for (const profile of profiles) {
    await check(`${profile} feature toolbar adapts to its own width`, async () => {
      const mobile = profile === "ios" || profile === "android";
      const page = await browser.newPage({
        viewport: { width: mobile ? 375 : 1280, height: 800 },
        hasTouch: mobile, isMobile: mobile,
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
          json: [
            { pid: 101, name: "fixture", status: "running", cpu: 1, mem: 2 },
            { pid: 102, name: "worker", status: "sleeping", cpu: 5, mem: 1 },
          ],
        }));
        await page.goto(`${base}/processes`);
        const frame = page.locator(`[data-chrome="${profile}"][data-win-app="processes"]`);
        const search = frame.locator('input[type="search"]');
        await search.waitFor({ state: "visible", timeout: 20_000 });
        await frame.locator('[data-processes-state="ready"]').waitFor();
        const sizes = await frame.evaluate((el, narrow) => {
          // Resize and measure in the same layout pass once the summary pane exists.
          if (narrow) el.style.width = "312px";
          const body = el.querySelector(".win-body");
          const header = body.querySelector(".feature-header");
          const field = header.querySelector('input[type="search"]').getBoundingClientRect();
          const button = header.querySelector("button").getBoundingClientRect();
          return {
            width: el.getBoundingClientRect().width,
            container: getComputedStyle(body).containerName,
            padding: getComputedStyle(body).padding,
            overflow: body.scrollWidth - body.clientWidth,
            secondRow: field.bottom <= button.top,
            fieldHeight: field.height, buttonHeight: button.height,
            inset: field.left - body.getBoundingClientRect().left,
          };
        }, !mobile);
        if (!mobile) assert.equal(sizes.width, 312);
        assert.equal(sizes.container, "feature");
        assert.equal(sizes.padding, "0px");
        assert.ok(sizes.inset >= 8 && sizes.inset <= 20, `${profile} search inset is ${sizes.inset}px`);
        assert.ok(sizes.overflow <= 1, `${profile} overflows by ${sizes.overflow}px`);
        assert.ok(sizes.secondRow, "actions need their own row below the narrow search field");
        if (mobile) {
          const target = profile === "ios" ? 44 : 48;
          assert.ok(Math.min(sizes.fieldHeight, sizes.buttonHeight) >= target);
          await frame.getByRole("checkbox", { name: "Auto refresh" }).uncheck();
          await frame.getByRole("combobox", { name: "Sort by" }).selectOption("mem");
          await frame.getByRole("button", { name: "Details for fixture" }).click();
          assert.equal(await frame.locator(".proc-name").first().innerText(), "fixture");
          await frame.getByRole("button", { name: "Descending" }).click();
          assert.equal(await frame.locator(".proc-name").first().innerText(), "worker");
          assert.match(await frame.getByRole("region", { name: "Process detail" }).innerText(), /PID 101/);
        }
        await search.fill("absent-process");
        await frame.getByRole("button", { name: "Clear filters" }).click();
        assert.equal(await search.inputValue(), "");
        assert.ok(await search.evaluate((el) => document.activeElement === el));
        if (profile === "dashboard") await checkDashboardWindows(page, search);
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
  await check("keyboard focus clears the title bar in a scrolling device list", async () => {
    const page = await browser.newPage({ viewport: { width: 1512, height: 982 }, reducedMotion: "reduce" });
    const time = Date.UTC(2026, 11, 8);
    const count = 36;
    const approved = Object.fromEntries(Array.from({ length: count }, (_, i) =>
      [`browser-${i}`, { label: `Device ${i}`, approvedAt: time - i, role: "viewer" }]));
    try {
      await page.route("**/api/auth/devices", (route) => route.fulfill({ json: { approved, pending: {} } }));
      await page.goto(`${base}/devices`);
      const win = page.locator('[data-win-app="devices"][data-chrome="macos"]');
      const rows = win.locator(".access-layout.split .access-row");
      await rows.last().focus({ timeout: 7_000 });
      assert.equal(await rows.count(), count);
      const title = await win.locator(".win-bar").boundingBox();
      for (let i = count - 1; i >= 0; i--) {
        if (i < count - 1) await page.keyboard.press("Shift+Tab");
        const box = await rows.nth(i).evaluate((node) => ({
          focused: document.activeElement === node, y: node.getBoundingClientRect().y,
        }));
        assert.ok(box.focused && box.y >= title.y + title.height - 0.5, `Device ${i} must clear title`);
      }
    } finally {
      await page.close();
    }
  });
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
      await panel.getByRole("button", { name: /Second device/ }).click();
      await panel.getByRole("button", { name: "Manage access", exact: true }).click();
      const role = panel.locator("#approved-role-second");
      await role.selectOption("owner");
      await panel.getByRole("button", { name: "Cancel", exact: true }).click();
      assert.equal(await role.inputValue(), "viewer");
      assert.equal(writes.length, 0);
      await role.selectOption("operator");
      await panel.getByRole("button", { name: "Change to operator" }).click();
      await panel.getByText("Device role updated.").waitFor();
      await panel.getByRole("dialog").waitFor({ state: "hidden" });
      assert.deepEqual(writes, [{ deviceId: "second", action: "set_role", role: "operator" }]);
    } finally {
      await page.close();
    }
  });

  await check("device list scopes approvals, failed writes and revocation to the selected device", async () => {
    const page = await browser.newPage({ viewport: { width: 360, height: 740 }, hasTouch: true });
    const writes = [];
    const time = Date.UTC(2026, 11, 8);
    const approved = Object.fromEntries(Array.from({ length: 34 }, (_, i) =>
      [`browser-${i}`, { label: "Chrome · Windows", approvedAt: time - i, role: "viewer" }]));
    approved["fixture-owner-0001"] = { label: "My phone", approvedAt: time, role: "owner" };
    const pending = { laptop: { label: "New laptop", firstSeen: time, lastSeen: time, attempts: 1, ip: "192.0.2.1" } };
    try {
      await page.route("**/api/auth/devices", (route) => {
        if (route.request().method() === "POST") {
          const body = route.request().postDataJSON();
          writes.push(body);
          if (writes.length === 1) return route.fulfill({ status: 403, json: {} });
          if (body.action === "revoke") delete approved[body.deviceId];
          if (body.action === "approve") {
            approved[body.deviceId] = { label: body.label, approvedAt: time, role: body.role };
            delete pending[body.deviceId];
          }
        }
        return route.fulfill({ json: { pending, approved } });
      });
      await page.goto(`${base}/devices`);
      const panel = page.locator('[data-devices-state="ready"]');
      const button = (name) => panel.getByRole("button", { name });
      const dialog = panel.getByRole("dialog");
      const search = panel.getByRole("searchbox");
      await button(/My phone/).click();
      assert.equal(await dialog.getByRole("combobox").count(), 0);
      assert.equal(await button("Revoke access").count(), 0);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.equal(await panel.locator(".access-row").count(), 36);
      await search.fill("not found");
      await button("Clear search").click();
      await button(/New laptop/).click();
      await button("Approve as viewer").click();
      await dialog.getByRole("alert").waitFor();
      await button("Approve as viewer").click();
      await panel.getByText("Device approved.").waitFor();
      assert.equal(await panel.getByRole("heading", { name: /Requests/ }).count(), 0);
      await search.fill("browser-27");
      await button(/Chrome/).click();
      await button("Revoke access").click();
      await button("Cancel").click();
      assert.equal(writes.length, 2);
      await button("Revoke access").click();
      await button("Confirm revoke").click();
      await panel.getByText("Device revoked.").waitFor();
      assert.deepEqual(writes[0], { deviceId: "laptop", action: "approve", label: "New laptop", role: "viewer" });
      assert.deepEqual(writes[1], writes[0]);
      assert.deepEqual(writes[2], { deviceId: "browser-27", action: "revoke" });
      assert.equal(await panel.locator(".access-row").count(), 0);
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
