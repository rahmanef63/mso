import assert from "node:assert/strict";
import { expect } from "@playwright/test";

const root = "/home/fixture";
const dir = (name) => ({ name, kind: "dir", size: 0 });
const image = (name) => ({ name, kind: "file", size: 340, mime: "image/png" });

async function serve(page) {
  const loads = [];
  const previews = [];
  await page.route("**/api/v1/fs/list**", (route) => {
    const path = new URL(route.request().url()).searchParams.get("path") || root;
    loads.push(path);
    const entries = path === root ? [dir("Projects"), image("coast.png"), image("error.png")]
      : path.endsWith("/Projects") ? [dir("Archive"), image("scan.png")] : [image("coast.png")];
    return route.fulfill({ json: { path, parent: "/home", roots: [{ label: "Home", path: root }], entries } });
  });
  await page.route("**/api/v1/fs/raw**", (route) => {
    const args = new URL(route.request().url()).searchParams;
    previews.push(args);
    if (args.get("w") === "512" && args.get("path").endsWith("/error.png")) return route.fulfill({ status: 404, body: "" });
    return route.fulfill({ contentType: "image/svg+xml", body:
      '<svg xmlns="http://www.w3.org/2000/svg" width="150" height="100"><rect width="150" height="100" fill="teal"/></svg>' });
  });
  return { loads, previews };
}

export async function checkFileViews({ browser, base }, viewport) {
  const mobile = viewport.width < 1400;
  const page = await browser.newPage({ baseURL: base, viewport, hasTouch: mobile, serviceWorkers: "block", reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.setDefaultTimeout(6000);
  try {
    const { loads, previews } = await serve(page);
    await page.addInitScript((override) => {
      localStorage.setItem("sv:shell", JSON.stringify({ desktop: "macos", mobile: "ios", override }));
      localStorage.setItem("mso:onboarding:v1", "done");
    }, mobile ? "ios" : "macos");
    await page.goto("/files/home/fixture");
    const files = page.locator('.files-shell[data-files-state="ready"]');
    const modes = files.locator(".file-modes:visible, .touch-modes:visible");
    const button = (scope, name) => scope.getByRole("button", { name, exact: true });
    async function choose(name) {
      if (await modes.count()) await button(modes, name).click();
      else {
        await button(files, "View").click();
        await button(files.locator(".files-popover:popover-open"), name).click();
      }
    }
    await expect(files.locator(".list-thumbnail img")).toHaveCount(2);
    if (mobile) await expect(page.locator(".mobile-app-bar")).toHaveCSS("backdrop-filter", "none");
    await choose("Tree");
    const folder = files.locator('.tree-open-btn[title="Projects"]');
    await folder.press("ArrowRight");
    const child = files.locator('.tree-open-btn[title="Archive"]');
    await expect(child).toBeVisible();
    await expect(files.locator('.tree-item[data-entry-name="scan.png"]')).toHaveAttribute("data-drop-dir", root + "/Projects");
    await folder.press("ArrowRight");
    await expect(child).toBeFocused();
    await child.press("ArrowLeft");
    await expect(folder).toBeFocused();
    await folder.press("ArrowLeft");
    await expect(child).toHaveCount(0);
    if (!mobile) {
      const metrics = await files.locator(".tree-row-grid").first().evaluate((row) => {
        const box = row.getBoundingClientRect();
        const text = row.querySelector(".entry-label");
        return [box.height, text.getBoundingClientRect().left - box.left, getComputedStyle(text).fontSize];
      });
      assert.deepEqual(metrics, [20, 51, "13px"]);
    }
    await choose("Columns");
    const columns = files.locator(".folder-column");
    const projects = columns.first().locator(".column-item").first();
    await projects.press("ArrowRight");
    const archive = columns.nth(1).locator(".column-item").first();
    await expect(archive).toBeFocused();
    await archive.press("ArrowRight");
    await expect(columns).toHaveCount(3);
    await expect(columns.nth(2).locator(".column-item")).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(archive).toBeFocused();
    await button(columns.nth(1), "Back to parent column").click();
    await expect(projects).toBeFocused();
    await projects.click();
    await expect(columns).toHaveCount(2);
    assert.equal(loads.filter((p) => p === root + "/Projects").length, 1, "reuse the loaded branch across views");
    await choose("Gallery");
    const stage = files.locator(".gallery-stage");
    await button(files, "Select coast.png").click();
    await expect(stage).toHaveAccessibleName("Open coast.png");
    await expect(stage.locator("img")).toHaveAttribute("src", /w=512/);
    await page.keyboard.press("End");
    await expect(stage.locator("svg")).toBeVisible();
    await expect(button(files, "Select error.png").locator("img")).toBeVisible();
    await page.keyboard.press("ArrowLeft");
    await expect(stage).toHaveAccessibleName("Open coast.png");
    await page.keyboard.press("F2");
    const rename = files.locator(".rename-inline-row input");
    await expect(rename).toHaveValue("coast.png");
    await rename.press("Escape");
    await expect(rename).toHaveCount(0);
    await expect(files.getByRole("checkbox", { name: "Select coast.png", exact: true })).toBeChecked();
    assert.ok(previews.every((q) => q.has("thumb") && ["32", "96", "512"].includes(q.get("w"))));
    assert.ok(previews.some((q) => q.get("w") === "96"));
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}
