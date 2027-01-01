import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { checkFileViews } from "./window-shell-files-views.mjs";

const mac = { width: 1512, height: 982 };
const pad = { width: 1210, height: 834 };
const phone = { width: 402, height: 874 };
const small = { width: 320, height: 700 };

async function inBounds(panel, viewport) {
  await expect(panel).toBeVisible();
  const r = await panel.boundingBox();
  assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.width <= viewport.width + 1 && r.y + r.height <= viewport.height + 1,
    "panel stays on screen at " + viewport.width + " " + JSON.stringify(r));
  return r;
}

async function desktopMenu(page) {
  const bar = page.locator(".macos-menubar");
  const trigger = bar.getByRole("menuitem", { name: "MSO menu", exact: true });
  const parent = bar.getByRole("menu", { name: "MSO", exact: true });
  const choices = bar.getByRole("menu", { name: "Switch Shell", exact: true });
  const switcher = parent.getByRole("menuitem", { name: /Switch Shell/ });
  await expect(bar).toHaveCSS("height", "34px");
  for (const viewport of [mac, { width: 660, height: 900 }, mac]) {
    await page.setViewportSize(viewport);
    await trigger.press("Enter");
    await expect(parent).toHaveCSS("width", "260px");
    await expect(parent).toHaveCSS("border-radius", "12px");
    await switcher.press("ArrowRight");
    await expect(choices).toHaveCSS("width", "228px");
    const r = await inBounds(parent, viewport);
    const s = await inBounds(choices, viewport);
    assert.ok(Math.abs(s.x - r.x - r.width + 5) < 1, "submenu overlaps the main menu by 5px");
    await page.keyboard.press("Escape");
    await expect(choices).toBeHidden();
    await expect(switcher).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await expect(parent).toBeHidden();
    await expect.poll(() => bar.evaluate((b) => {
      const a = b.querySelector(".menubar-left").getBoundingClientRect();
      const status = b.querySelector(".menubar-right").getBoundingClientRect();
      return a.right - status.left;
    })).toBeLessThanOrEqual(0);
  }
}

async function touchMenu(page) {
  const actions = page.getByRole("button", { name: "Actions", exact: true });
  const parent = page.getByRole("group", { name: "Actions", exact: true });
  const view = parent.getByRole("button", { name: "View", exact: true });
  const branch = page.locator(".touch-branch:popover-open");
  for (const viewport of [pad, phone, small, pad]) {
    await page.setViewportSize(viewport);
    await actions.click();
    await expect(parent).toHaveCSS("width", "250px");
    await expect(parent).toHaveCSS("border-radius", "34px");
    await expect(view).toHaveCSS("height", "44px");
    await expect(parent.locator(".touch-quick")).toHaveCSS("height", "56px");
    const box = await inBounds(parent, viewport);
    await view.press("ArrowRight");
    const pop = await inBounds(branch, viewport);
    if (viewport === pad) {
      const overlap = Math.min(box.x + box.width, pop.x + pop.width) - Math.max(box.x, pop.x);
      assert.ok(Math.abs(overlap - 8) < 1, "tablet submenu opens alongside the commands");
      await page.keyboard.press("ArrowLeft");
    } else {
      await branch.getByRole("button", { name: "Back to Actions" }).click();
    }
    await expect(branch).toBeHidden();
    await expect(view).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(parent).toBeHidden();
    await expect(actions).toBeFocused();
  }
}

async function syntheticFiles(page, shell) {
  const root = "/home/fixture";
  const requests = [];
  const names = ["beach.png", "very-long-unbroken-file-name-that-does-not-fit.png", "error.png"];
  // Trust the filename the raw endpoint uses, even if a listing has stale PNG metadata.
  if (shell === "macos") names.push("vector.SVG", "bitmap.bmp", "site.ico");
  await page.route("**/api/v1/fs/list**", (route) => route.fulfill({ json: {
    path: root, parent: "/home", roots: [{ label: "Home", path: root }],
    entries: names.map((name) => ({ name, ext: "png", kind: "file", mime: "image/png", size: 500, mtime: 1700000000000 })),
  } }));
  await page.route("**/api/v1/fs/raw**", (route) => {
    const params = new URL(route.request().url()).searchParams;
    const name = params.get("path").split("/").pop();
    const thumb = params.has("thumb");
    requests.push([name, thumb, params.get("w")]);
    if (name === names[2] || (name === names[1] && thumb)) return route.fulfill({ status: 404, body: "" });
    return route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="96"><rect width="160" height="96" fill="#247aac"/></svg>' });
  });
  await page.addInitScript((override) => {
    localStorage.setItem("mso:onboarding:v1", "done");
    localStorage.setItem("sv:shell", JSON.stringify({ desktop: "macos", mobile: "ios", override }));
  }, shell);
  await page.goto("/files/home/fixture");
  const files = page.locator('.files-shell[data-files-state="ready"]');
  await expect(files).toHaveCount(1);
  return { files, requests, names };
}

async function exercise(ctx, shell) {
  const desktop = shell === "macos";
  const page = await ctx.browser.newPage({ baseURL: ctx.base, viewport: desktop ? mac : pad, serviceWorkers: "block", reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(7000);
  try {
    const { files, requests, names } = await syntheticFiles(page, shell);
    if (desktop) {
      await desktopMenu(page);
      const previews = files.locator(".list-thumbnail");
      await expect(previews).toHaveCount(names.length);
      const loaded = previews.locator("img");
      await expect(loaded).toHaveCount(1);
      await expect.poll(() => loaded.evaluate((img) => img.naturalWidth)).toBe(160);
      const dimensions = await loaded.evaluate((img) =>
        [img.parentElement.offsetWidth, img.parentElement.offsetHeight, img.offsetWidth, img.offsetHeight]);
      assert.deepEqual(dimensions, [18, 18, 14, 14]);
      assert.ok(requests.every(([, thumb, w]) => thumb && w === "32"), "Only small list previews");
      assert.deepEqual([...new Set(requests.map(([path]) => path))].sort(), names.slice(0, 3).sort(),
        "Formats without server thumbnails must render badges without a network request");
      const trigger = files.getByRole("button", { name: "Actions for " + names[0], exact: true });
      await trigger.click();
      const menu = files.locator(".entry-menu-wrap .files-popover:popover-open");
      await expect(menu).toHaveCSS("width", "244px");
      await expect(menu.locator("button").first()).toHaveCSS("height", "24px");
      await expect(menu.locator("a")).toHaveCSS("height", "24px");
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
    } else await touchMenu(page);
    const switchView = async (name) => {
      await files.getByRole("button", { name: "View", exact: true }).click();
      await files.locator(".files-popover:popover-open").getByRole("button", { name, exact: true }).click();
    };
    await switchView("Icons");
    const tiles = files.locator(".icon-cell");
    await expect(tiles).toHaveCount(names.length);
    for (const name of names.slice(0, 2)) {
      const img = files.locator('[data-entry-row="' + name + '"] .apple-img-thumb');
      await expect(img).toBeVisible();
      await expect.poll(() => img.evaluate((n) => n.naturalWidth)).toBe(160);
      await expect(img).toHaveCSS("object-fit", "contain");
    }
    await expect(files.locator('[data-entry-row="error.png"] .apple-media-tile')).toBeVisible();
    assert.ok(requests.some(([name, thumb]) => name === names[1] && !thumb));
    assert.ok(!requests.some(([name, thumb]) => name === names[0] && !thumb));
    const check = files.getByRole("checkbox", { name: "Select beach.png" });
    const tile = files.locator('[data-entry-open="beach.png"]');
    await expect(check).toHaveCount(0);
    if (desktop) {
      await tile.click();
      await expect(tile).toHaveAttribute("aria-pressed", "true");
      await expect(check).toHaveCount(0);
    } else {
      await files.getByRole("button", { name: "Select", exact: true }).click();
      await check.check();
      await expect(tile).toHaveAttribute("aria-pressed", "true");
      for (const size of [phone, small, pad]) {
        await page.setViewportSize(size);
        await expect(tiles).toHaveCount(names.length);
        await expect(check).toBeChecked();
        await expect.poll(() => files.locator(".icon-grid").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      }
    }
    for (const [name, mode] of [["Details", "details"], ["Tree", "tree"], ["List", "list"]]) {
      await switchView(name);
      await expect(files.locator('[data-view-mode="' + mode + '"]')).toBeVisible();
      if (mode === "details") await expect(files.locator('[data-entry-open="beach.png"]')).toHaveAttribute("aria-pressed", "true");
      await expect(files).toHaveCount(1);
    }
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

export async function runMenuChecks(ctx) {
  for (const viewport of [mac, pad, phone]) {
    await ctx.check(`Files views keep selection, keyboard focus and folder context at ${viewport.width}px`,
      () => checkFileViews(ctx, viewport));
  }
  await ctx.check("MSO menu fits wide and compact desktops, restores focus and reuses the Files views", () => exercise(ctx, "macos"));
  await ctx.check("Files Actions opens a tablet submenu and a compact phone view with thumbnail fallback", () => exercise(ctx, "ios"));
}
