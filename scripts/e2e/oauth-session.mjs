import { expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

// The caller registers a synthetic client and intercepts its callback locally.
export async function oauthSessionJourney(page, url, capture) {
  const width = page.viewportSize().width;
  await page.emulateMedia({ colorScheme: width < 600 ? "dark" : "light" });
  const session = page.getByRole("form", { name: "Izin terbatas untuk satu sesi" });
  const grant = session.getByRole("button", { name: "Izinkan semua untuk sesi ini" });
  const request = new URL(url);
  request.searchParams.set("scope", "read offline_access");
  const open = () => page.goto(request.href);
  await open();
  await expect(grant).toBeVisible();
  await expect(page.getByRole("radio", { name: /^Read only/ })).toBeChecked();
  await expect(session.locator('[name="offline_access"]')).toHaveValue("0");
  await expect(session.locator('[name="scope"]')).toHaveValue("read");
  await expect(session.getByRole("textbox")).toHaveValue("");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const checks = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(checks.violations.map(v => v.id)).toEqual([]);
  await capture(page, "mso-consent-" + width);
  await session.getByRole("button", { name: "Tolak" }).click();
  await page.waitForURL(u => u.searchParams.get("error") === "access_denied");
  await open();
  await grant.click();
  await page.waitForURL(u => u.searchParams.has("code"));
  await open();
  await expect(grant).toHaveCount(0);
  await expect(page.locator("time")).toBeVisible();
  await page.getByRole("button", { name: "Gunakan izin sesi" }).click();
  await page.waitForURL(u => u.searchParams.has("code"));
  await open();
  await capture(page, "mso-consent-active-" + width);
  await page.getByRole("button", { name: "Cabut izin sesi" }).click();
  await expect(page.getByRole("heading", { name: "Izin sesi dicabut" })).toBeVisible();
  await open();
  await expect(grant).toBeVisible();
  await page.emulateMedia({ colorScheme: null });
}
