import assert from "node:assert/strict";
import { expect } from "@playwright/test";

const desktop = { width: 1512, height: 982 };
const tablet = { width: 1210, height: 834 };
const phone = { width: 402, height: 874 };

export function mockProcesses(page) {
  return page.route("**/api/v1/sys/processes", (route) => route.fulfill({ json: [
    { pid: 101, name: "fixture", status: "running", cpu: 1, mem: 2 },
    { pid: 102, name: "worker", status: "sleeping", cpu: 5, mem: 1 },
  ] }));
}

export async function measureProcessToolbar(frame, mobile) {
  await frame.locator('[data-processes-state="ready"]').waitFor();
  return frame.evaluate((el, narrow) => {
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
}

async function panel(ctx, app, shell, verify) {
  const touch = shell === "ios";
  const page = await ctx.browser.newPage({
    baseURL: ctx.base, viewport: touch ? tablet : desktop, hasTouch: touch,
    colorScheme: "dark", reducedMotion: "reduce", serviceWorkers: "block",
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(7000);
  try {
    await page.addInitScript((override) => {
      localStorage.setItem("mso:onboarding:v1", "done");
      localStorage.setItem("sv:shell", JSON.stringify({ desktop: "macos", mobile: "ios", override }));
    }, shell);
    if (app === "processes") await mockProcesses(page);
    await page.goto("/" + app);
    const frame = page.locator('[data-win-app="' + app + '"][data-chrome="' + shell + '"]');
    await expect(frame).toBeVisible();
    await verify(frame, async (width) => {
      if (touch) await page.setViewportSize(width === phone.width ? phone : tablet);
      else await frame.evaluate((el, w) => {
        el.style.width = w + "px";
        el.style.height = "600px";
      }, width);
      await expect(frame).toHaveCount(1);
      if (!touch) await expect(frame).toHaveCSS("width", width + "px");
    }, touch);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function fits(frame, selectors) {
  for (const selector of [".win-body", ...selectors]) {
    const item = frame.locator(selector);
    await expect(item).toHaveCount(1);
    await expect(item).toBeVisible();
    await expect.poll(() => item.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const body = el.closest(".win-body").getBoundingClientRect();
      return Math.max(el.scrollWidth - el.clientWidth, body.left - box.left, box.right - body.right);
    }), { message: selector + " fits the window horizontally" }).toBeLessThanOrEqual(1);
  }
}

async function alfa(frame, resize, touch) {
  const sidebar = frame.locator(".threads-pane");
  const chat = frame.locator(".chat-pane");
  const input = frame.locator(".composer-input");
  const wide = async () => {
    await resize(touch ? tablet.width : 900);
    await expect(sidebar).toHaveCSS("width", touch ? "320px" : "240px");
    await expect(frame.locator(".chat-header")).toHaveCSS("height", touch ? "131px" : "52px");
    await expect(frame.locator(".room-backdrop")).toHaveCount(0);
    await expect(chat).not.toHaveAttribute("inert", "");
    await fits(frame, [".assistant-shell", ".chat-header", ".composer-shell", ".threads-pane"]);
    const rail = await sidebar.boundingBox();
    const content = await chat.boundingBox();
    assert.ok(Math.abs(rail.x + rail.width - content.x) <= 1, "sidebar and chat meet without overlap");
  };
  await wide();
  const toggle = frame.locator(".tools-toggle");
  const checkInspector = async () => {
    await toggle.click();
    const close = frame.getByRole("button", { name: "Close inspector", exact: true });
    await expect(close).toBeVisible();
    await close.click();
    await expect(close).toHaveCount(0);
    await expect(toggle).toBeFocused();
    await expect(input).toHaveValue("Unsaved fixture draft");
  };
  await input.fill("Unsaved fixture draft");
  await checkInspector();
  await resize(touch ? phone.width : 600);
  await checkInspector();
  await frame.locator(".show-chats").click();
  await expect(frame.locator(".room-backdrop")).toHaveCount(1);
  await expect(chat).toHaveJSProperty("inert", true);
  await fits(frame, [".threads-pane", ".pane-head"]);
  if (touch) {
    await expect(sidebar).toHaveCSS("width", "402px");
    await expect(sidebar.locator(".pane-head")).toHaveCSS("height", "125px");
    await expect(sidebar.locator("nav button").first()).toHaveCSS("height", "52px");
  }
  await sidebar.locator(".hide-chats").click();
  await expect(input).toHaveValue("Unsaved fixture draft");
  await wide();
  await expect(input).toHaveValue("Unsaved fixture draft");
}

async function processes(frame, resize, touch) {
  const rows = frame.locator(".process-table tr[data-selected]");
  const detail = rows.first().locator(".detail-btn");
  for (const width of touch ? [tablet.width, phone.width, tablet.width] : [1200, 600, 900]) {
    await resize(width);
    await expect(rows).toHaveCount(2);
    await expect(rows.first().locator("td")).toHaveCount(6);
    await fits(frame, ["[data-processes-state]", ".process-table", ".process-scroll"]);
    if (width === phone.width) await expect(rows.first()).toHaveCSS("height", "68px");
    else if (width > 600) {
      await expect(rows.first()).toHaveCSS("height", touch ? "52px" : "20px");
      await expect(frame.locator(".process-table thead th").first()).toHaveCSS("height", touch ? "48px" : "28px");
      if (touch) await expect(frame.locator(".process-scroll")).toHaveCSS("width", "648px");
    }
    await detail.click();
    const region = frame.getByRole("region", { name: "Process detail" });
    await expect(region).toBeVisible();
    await detail.click();
    await expect(region).toHaveCount(0);
  }
}

async function finder(frame, resize) {
  const toolbar = frame.locator(".finder-toolbar");
  await expect(frame.locator('.files-shell[data-files-state="ready"]')).toHaveCount(1);
  for (const width of [900, 600, 799, 800, 1049, 1050, 1200, 900]) {
    await resize(width);
    await fits(frame, [".files-shell", ".finder-toolbar", ".files-tools"]);
    const title = frame.locator(":scope > .win-bar");
    const toggle = frame.getByRole("button", { name: "Toggle sidebar", exact: true });
    if (width < 800) {
      // A narrow window can still offer its own drawer action with the same label.
      await expect(frame.locator("[data-window-rail-toggle]")).toBeHidden();
      await expect(frame.getByRole("searchbox").first()).toBeVisible();
      const [top, row] = await Promise.all([title.boundingBox(), toolbar.boundingBox()]);
      assert.ok(top.y + top.height <= row.y + 1, "narrow window keeps its own title row");
      continue;
    }
    const compact = width < 1050;
    await expect(title).toHaveCSS("height", compact ? "40px" : "52px");
    await expect(toolbar).toHaveCSS("height", compact ? "40px" : "52px");
    const search = toolbar.getByRole("searchbox");
    await expect(search).toHaveCSS("width", "120px");
    await expect(search).toHaveCSS("height", "24px");
    await expect(toolbar.locator(".finder-trail")).toBeVisible();
    await expect(toolbar.locator(".file-modes button:visible")).toHaveCount(compact ? 0 : 6);
    if (width === 800 || width === 1200) {
      const more = toolbar.getByRole("button", { name: "More commands" });
      await more.press("ArrowDown");
      const popup = toolbar.locator(".files-popover:popover-open");
      await expect(popup.getByRole("button", { name: "Upload files" })).toBeVisible();
      await expect(popup.getByRole("button", { name: "Refresh", exact: true })).toBeVisible();
      await expect(popup.locator(".compact-views button:visible")).toHaveCount(compact ? 6 : 0);
      await popup.getByRole("button", { name: "Upload files" }).press("Escape");
      await expect(more).toBeFocused();
    }
    const rail = frame.locator(".files-sidebar");
    await expect(rail).toHaveCSS("width", "240px");
    const bar = await toolbar.boundingBox();
    const side = await rail.boundingBox();
    assert.ok(Math.abs(side.y - bar.y - bar.height) <= 1, "sidebar and toolbar meet on the same baseline");
    assert.ok(Math.abs(side.x + side.width - bar.x) <= 1, "toolbar starts beside the sidebar");
    if (width === 800 || width === 1050) {
      await toggle.click();
      await expect(rail).toBeHidden();
      const [buttons, collapsed] = await Promise.all([title.boundingBox(), toolbar.boundingBox()]);
      assert.ok(buttons.x + buttons.width <= collapsed.x, "collapsed tools clear the window controls");
      await toggle.click();
      await expect(rail).toBeVisible();
      await expect(toolbar).toHaveCSS("height", compact ? "40px" : "52px");
    }
  }
}

export async function runPanelLayoutChecks(ctx) {
  for (const shell of ["macos", "ios"]) {
    await ctx.check(shell + " Alfa keeps a draft across sidebar and overlay layouts", () => panel(ctx, "assistant", shell, alfa));
    await ctx.check(shell + " Processes keeps six fields and one detail after resize", () => panel(ctx, "processes", shell, processes));
  }
  await ctx.check("Finder restores its compact toolbar and sidebar after resizing", () => panel(ctx, "files", "macos", finder));
}
