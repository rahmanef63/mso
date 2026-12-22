import assert from "node:assert/strict";
import { runSectionCases } from "./_settings-sections-harness.mjs";

const focused = (page) => page.evaluate(() => document.activeElement?.id);
const signIn = async (page) => {
  await page.locator("#mso-login-password").fill("secret-one");
  await page.keyboard.press("Enter");
};

await runSectionCases({
  "a rejected password returns focus to the field": async (open) => {
    const page = await open("login", { "POST /api/auth/login": () => ({ status: 401, body: { error: "bad_password" } }) });
    await signIn(page);
    await page.getByRole("alert").waitFor();
    assert.equal(await focused(page), "mso-login-password");
    assert.equal(await page.locator("#mso-login-password").inputValue(), "");
    assert.equal(await page.locator("#mso-login-password").getAttribute("aria-describedby"), "mso-login-error");
  },
  "an unconfigured host explains what to set": async (open) => {
    const page = await open("login", { "POST /api/auth/login": () => ({ status: 500, body: { error: "not_configured" } }) });
    await signIn(page);
    await page.getByRole("alert").waitFor();
    assert.match(await page.getByRole("alert").innerText(), /OS_LOGIN_PASSWORD/);
  },
});
