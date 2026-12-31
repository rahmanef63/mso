import assert from "node:assert/strict";
import { expect } from "@playwright/test";

const tablet = { width: 1210, height: 834 };
const phone = { width: 402, height: 874 };
const desktop = { width: 1512, height: 982 };

const catalog = [
  { id: "alfa", name: "Basic" },
  { id: "fixture-orbit", name: "Orbit", reasoning: true, vision: true },
].map((entry) => ({ ...entry, provider: "demo", ref: "demo/" + entry.id }));
const responses = new Map([
  ["/api/config", { provider: "demo", model: catalog[0].id, offlineDemo: true,
    providers: [{ id: "demo", name: "Demo", hasKey: false,
      alfa: { status: "sample", revision: "offline", models: [catalog[0].id], disabled: [], expiresAt: 0 } }],
    hasApiKey: false, tokenSaver: "off" }],
  ["/api/models/providers", { providers: [{ id: "demo", name: "Demo", modelCount: catalog.length }] }],
  ["/api/models", { models: catalog }],
]);

async function checkModels({ browser, base }, shell) {
  const ios = shell === "ios";
  const page = await browser.newPage({
    viewport: ios ? tablet : desktop, serviceWorkers: "block", reducedMotion: "reduce",
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.setDefaultTimeout(12_000);
  try {
    await page.addInitScript((override) => {
      localStorage.setItem("mso:onboarding:v1", "done");
      localStorage.setItem("sv:shell", JSON.stringify({ desktop: "macos", mobile: "ios", override }));
    }, shell);
    // Scope these responses to this page. The shared owner fixture handles the shell.
    await page.route((url) => responses.has(url.pathname), (route) => {
      const request = route.request();
      const { pathname } = new URL(request.url());
      if (request.method() !== "GET") {
        errors.push(`Unexpected ${request.method()} ${pathname}`);
        return route.fulfill({ status: 405, json: {} });
      }
      return route.fulfill({ json: responses.get(pathname) });
    });
    await page.goto(base + "/settings");
    const settings = page.locator(`.workspace[data-chrome="${shell}"] [data-settings-state="ready"]`);
    const navigation = settings.locator('[data-settings-section="models"]');
    const section = settings.locator("[data-ai-settings-state]");
    const search = section.getByRole("searchbox", { name: "Search models" });
    const model = section.getByLabel("Model ID", { exact: true });
    const items = section.getByRole("list", { name: "Available models" }).getByRole("button");

    const sections = settings.getByRole("button", { name: "Sections", exact: true });
    if (!ios && await sections.isVisible()) await sections.click();
    const filter = settings.getByRole("searchbox", { name: "Search settings" });
    await filter.fill("no-such-setting-947");
    await expect(navigation).toHaveCount(0);
    await filter.press("Enter");
    await expect(section).toHaveCount(0);
    await settings.getByRole("button", { name: "Clear filters", exact: true }).click();
    await expect(filter).toHaveValue("");
    await expect(filter).toBeFocused();
    await expect(navigation).toBeVisible();
    if (ios) {
      await filter.fill("AI Models");
      for (const viewport of [tablet, phone, tablet]) {
        await page.setViewportSize(viewport);
        const width = Math.min(648, viewport.width - 40);
        await expect(filter).toHaveValue("AI Models");
        await expect(filter).toHaveCSS("width", width + "px");
        await expect(navigation).toHaveCSS("width", width + "px");
        await expect(navigation).toHaveCSS("height", "52px");
        await expect(navigation).toHaveCSS("border-top-left-radius", "26px");
        await expect.poll(async () => (await navigation.boundingBox())?.x).toBeCloseTo((viewport.width - width) / 2, 0);
        const label = navigation.locator(".ios-row-label");
        await expect(label).toHaveCSS("font-size", "17px");
        await expect(label).toHaveCSS("line-height", "22px");
      }
      await filter.press("Tab");
      await expect(navigation).toBeFocused();
      await navigation.press("Shift+Tab");
      await expect(filter).toBeFocused();
      await filter.press("Enter");
      await expect(settings.locator(".ios-detail-pane")).toBeFocused();
    } else {
      await navigation.click();
    }
    await expect(section).toHaveCount(1);
    await expect(items).toHaveCount(2);
    await expect(model).toHaveValue(catalog[0].id);
    const toggle = section.getByRole("switch", { name: "Show " + catalog[0].ref + " in Alfa" });
    await expect(toggle).toBeChecked();
    await expect.poll(async () => (await toggle.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    const originalForm = await model.evaluateHandle((input) => input.form);
    const originalSearch = await search.elementHandle();
    const assertLayout = async (sidebar) => {
      if (sidebar) await expect(navigation).toBeVisible();
      else await expect(navigation).toBeHidden();
      await expect(page.locator("[data-ai-settings-state]")).toHaveCount(1);
      await expect(page.locator("#ai-model-input")).toHaveCount(1);
      await expect(page.locator("#ai-model-search")).toHaveCount(1);
      await expect(model).toBeVisible();
      await expect(search).toBeVisible();
      assert.equal(await model.evaluate((input, form) => form !== null && input.form === form, originalForm), true,
        "resizing must preserve the existing model form");
      assert.equal(await search.evaluate((input, prior) => input === prior, originalSearch), true,
        "resizing must preserve the catalog input");
      for (const container of [settings, section]) {
        await expect.poll(() => container.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      }
      if (sidebar) {
        const [link, body] = await Promise.all([navigation.boundingBox(), section.boundingBox()]);
        assert.ok(link.x + link.width <= body.x + 1, "section navigation should sit beside the form");
      }
    };
    await assertLayout(ios);
    const card = section.locator(".settings-card").first();
    await expect(card.locator(".field").first()).toHaveCSS("height", ios ? "52px" : "42px");
    await expect(card).toHaveCSS("width", ios ? "648px" : "710px");
    if (ios) {
      const nav = settings.getByRole("navigation", { name: "AI Models sections" });
      await expect(nav).toHaveCSS("width", "491px");
      await expect.poll(async () => (await card.boundingBox()).x).toBeCloseTo(441, 0);
      await nav.getByRole("button", { name: "Find a model" }).click();
      await expect(search).toBeFocused();
      await nav.getByRole("button", { name: "Active", exact: true }).click();
      await expect(model).toBeInViewport();
    } else {
      const frame = page.locator('.win-frame[data-win-app="settings"]');
      await expect(sections).toBeVisible();
      await expect(frame).toHaveCSS("width", "750px");
      await expect(frame).toHaveCSS("height", "600px");
      await expect(frame.locator(".win-bar")).toHaveCSS("height", "31px");
      await sections.click();
      await expect(navigation).toBeVisible();
      await expect(filter).toBeFocused();
      await expect(frame.locator(".win-title")).toHaveCSS("opacity", "1");
      await settings.getByRole("button", { name: "Done", exact: true }).click();
      await expect(sections).toBeFocused();
      await expect(frame.locator(".win-title")).toHaveCSS("opacity", "0");
      await assertLayout(false);
    }
    await search.fill("Orbit");
    await expect(items).toHaveCount(1);
    await expect(items).toContainText("Orbit");
    await items.click();
    await expect(model).toHaveValue(catalog[1].id);

    if (ios) {
      for (const [viewport, device, sidebar] of [[phone, "iphone", false], [{ width: 820, height: 1000 }, "ipad", true], [tablet, "ipad", true]]) {
        await page.setViewportSize(viewport);
        await page.locator(`.ios-shell[data-device-form^="${device}"]`).waitFor();
        await assertLayout(sidebar);
        const pane = await settings.locator(".ios-detail-pane").boundingBox();
        const box = await card.boundingBox();
        assert.ok(Math.abs(box.width - Math.min(648, pane.width - 40)) < 1);
        assert.ok(Math.abs(box.x + box.width / 2 - pane.x - pane.width / 2) < 1);
        await expect(search).toHaveValue("Orbit");
        await expect(items).toHaveCount(1);
        await expect(items).toContainText("Orbit");
        await expect(model).toHaveValue(catalog[1].id);
      }
    }
    await search.clear();
    await expect(items).toHaveCount(2);
    await expect(model).toHaveValue(catalog[1].id);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

export async function runSettingsModelsChecks({ check, browser, base }) {
  await check("AI Models preserves its unsaved choice and catalog search from iPad to iPhone and back",
    () => checkModels({ browser, base }, "ios"));
  await check("macOS Settings uses one compact model form while filtering the catalog",
    () => checkModels({ browser, base }, "macos"));
}
