import assert from "node:assert/strict";
import { runSectionCases } from "./_settings-sections-harness.mjs";

// A control must never keep showing a value the host did not store.
const fail = () => ({ status: 500, body: { error: "disk full" } });
const automation = {
  prefs: { auto: false, channel: "stable" }, timer: { installed: false, enabled: false, active: false, nextRun: null },
  active: false, last: {}, drift: null, supported: true, reason: null,
};
const config = { provider: "anthropic", model: "m", providers: [], tokenSaver: "off" };

async function openAccount(open, routes) {
  const page = await open("settings", { "GET /api/auth/account": () => ({ body: { name: "Owner", icon: { type: "preset", id: "user" } } }), ...routes });
  await page.getByRole("button", { name: /^Open menu|sections/i }).first().click({ timeout: 2_000 }).catch(() => {});
  await page.locator('[data-settings-section="account"]').first().click();
  await page.locator("#settings-auto-lock").waitFor();
  return page;
}

await runSectionCases({
  "auto-lock: a failed save reverts the select and says so": async (open) => {
    const page = await openAccount(open, {
      "GET /api/prefs": () => ({ body: { tweaks: { autoLockMinutes: 0 } } }), "POST /api/prefs": fail,
    });
    const select = page.locator("#settings-auto-lock");
    const value = await select.locator("option").nth(2).getAttribute("value");
    await select.selectOption(value);
    await page.locator('.settings-card[data-autolock-state] [role="alert"]').waitFor();
    assert.equal(await select.inputValue(), "0");
  },
  "auto-lock: cannot be edited while the stored value is unknown": async (open) => {
    const page = await openAccount(open, { "GET /api/prefs": fail });
    await page.locator('.settings-card[data-autolock-state] [role="alert"]').waitFor();
    assert.equal(await page.locator("#settings-auto-lock").isDisabled(), true);
  },
  "update automation: a failed save leaves the toggle and channel unchanged": async (open) => {
    const page = await open("system", {
      "GET /api/v1/sys/cleanup": () => ({ body: { items: [], preview: { id: "p" } } }),
      "GET /api/v1/federation/status": () => ({ body: { running: false, connected: false } }),
      "GET /api/v1/sys/update/automation": () => ({ body: automation }),
      "POST /api/v1/sys/update/automation": fail,
    });
    await page.locator("#sys-auto-update").click();
    await page.getByText("disk full").waitFor();
    assert.equal(await page.locator("#sys-auto-update").isChecked(), false);
    await page.locator("#sys-update-channel").selectOption("main");
    await page.waitForTimeout(500);
    assert.equal(await page.locator("#sys-update-channel").inputValue(), "stable");
  },
  "output style: a failed save reverts the select": async (open) => {
    const page = await open("models", {
      "GET /api/config": () => ({ body: config }), "POST /api/config": fail,
      "GET /api/models/providers": () => ({ body: { providers: [] } }), "GET /api/models": () => ({ body: { models: [] } }),
    });
    await page.locator("#ai-token-saver").selectOption("caveman");
    await page.getByText("disk full").waitFor();
    assert.equal(await page.locator("#ai-token-saver").inputValue(), "off");
  },
});
