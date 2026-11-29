// A malformed /api/prefs payload must surface a readable error pane inside the window.
//
// Separate explicit case with its own deliberately invalid payload; the good fixture stays
// the default for every other check.

import { waitWorkspaceReady } from "./_os-matrix-servers.mjs";
import { installMalformedPrefs } from "./apple-review-fixtures.mjs";
import { shoot } from "./apple-review-screenshots.mjs";
import { probePrefsError } from "./apple-review-probes-phone.mjs";

export async function runPrefsErrorCase({ browser, record, report, outDir, origin, backendServer }) {
    // ---- Malformed preferences must surface a readable error pane --------
    // Separate explicit case with a deliberately invalid /api/prefs payload. The good
    // fixture stays the default for every other check.
    {
      const tag = "prefs-error-1440x900-dark";
      installMalformedPrefs(backendServer);
      const ctx = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        colorScheme: "dark",
        deviceScaleFactor: 1,
      });
      const page = await ctx.newPage();
      try {
        await page.goto(`${origin}/settings`, { waitUntil: "domcontentloaded" });
        await waitWorkspaceReady(page);
        await page.locator("[data-settings-state]").first().waitFor({ state: "visible", timeout: 12_000 });
        await page.waitForFunction(
          () => document.querySelector("[data-settings-state]")?.getAttribute("data-settings-state") === "error",
          undefined,
          { timeout: 12_000 },
        ).catch(() => {});
        await page.waitForTimeout(300);
        const errorPane = await page.evaluate(probePrefsError);
        const ok = errorPane.state === "error"
          && errorPane.hasErrorText
          && errorPane.alertInsideWindow
          && errorPane.insideWindow;
        record(`prefs-error-visible@${tag}`, ok ? "pass" : "fail", errorPane);
        await shoot(page, report, outDir, `${tag}-settings`, "malformed prefs error pane", { width: 1440, height: 900 });
      } catch (err) {
        record(`prefs-error-visible@${tag}`, "fail", {
          error: err instanceof Error ? err.message : String(err),
        });
      } finally {
        await ctx.close();
      }
    }
}
