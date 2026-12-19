import assert from "node:assert/strict";
import { expect } from "@playwright/test";

// Leave the last request pending so the owner switch exercises cancellation.
export async function exerciseStoredField({ page, detail, sample, reads, screenshot, setResponse }) {
  const show = detail.getByRole("button", { name: "Show API token for Alice GitHub" });
  const copy = detail.getByRole("button", { name: "Copy API token for Alice GitHub" });
  const masked = async () => assert.equal(await page.getByText(sample).count(), 0);
  await expect(show).toBeVisible();
  await expect(copy).toBeVisible();
  assert.equal(await detail.locator(".saved-field").count(), 1);
  assert.equal(reads.length, 0);
  await masked();
  await show.scrollIntoViewIfNeeded();
  assert.ok(await show.evaluate(el => el.offsetWidth >= 44 && el.offsetHeight >= 44));
  await page.screenshot({ path: `${screenshot}` });
  await show.focus();
  await show.press("Enter");
  await expect(detail.getByText(sample)).toBeVisible();
  await expect(detail.getByRole("button", { name: /Hide API token/ })).toHaveAttribute("aria-pressed", "true");
  assert.ok(await detail.locator(".saved-field").evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await page.keyboard.press("Escape");
  await expect(show).toBeVisible();
  await masked();
  await copy.click();
  await expect(detail.getByText("Copied. Access logged.")).toBeVisible();
  assert.ok(await page.evaluate(async value => await navigator.clipboard.readText() === value, sample));
  await masked();
  await show.click();
  await detail.getByRole("button", { name: /Hide API token/ }).click();
  await masked();
  await show.click();
  await expect(detail.getByText(sample)).toBeVisible();
  await page.clock.fastForward(31_000);
  await expect(show).toBeVisible();
  await masked();
  await show.click();
  await expect(detail.getByText(sample)).toBeVisible();
  await page.evaluate(() => document.querySelector(".workspace").setAttribute("inert", ""));
  await masked();
  await page.evaluate(() => document.querySelector(".workspace").removeAttribute("inert"));
  setResponse("refuse");
  await show.click();
  await expect(detail.getByText(/Owner role is required/)).toBeVisible();
  await masked();
  assert.ok(!await page.getByText(/private detail/).count());
  assert.equal(reads.length, 6);
  for (const request of reads) assert.deepEqual(request, {
    mode: "reveal", user: "alice", provider: "github", connection: "alice-gh", key: "token",
  });
  assert.ok(!await page.evaluate(value =>
    [location.href, JSON.stringify(localStorage), JSON.stringify(sessionStorage)].some(s => s.includes(value)), sample));
  await page.evaluate(() => navigator.clipboard.writeText("fixture cleared"));
  setResponse("pause");
  await copy.click();
  await expect.poll(() => reads.length).toBe(7);
}
