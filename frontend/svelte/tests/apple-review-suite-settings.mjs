// Keyboard reachability and the Appearance section for one viewport x theme tag.
//
// Tab must reach at least eight distinct stops, and every :focus-visible stop must paint an
// outline or a box-shadow. A focus ring that never paints is indistinguishable from a
// keyboard trap for a real user.

import { waitWorkspaceReady } from "./_os-matrix-servers.mjs";
import { shoot } from "./apple-review-screenshots.mjs";
import { probeFocus } from "./apple-review-probes-utils.mjs";

export async function runKeyboardSettingsChecks({ page, record, shoot, report, outDir, origin, tag, viewport }) {
          // ---- Keyboard: Tab + :focus-visible ------------------------------
          await page.goto(`${origin}/settings`, { waitUntil: "domcontentloaded" });
          await waitWorkspaceReady(page);
          await page.locator('[data-settings-state="ready"]').first().waitFor({ state: "visible", timeout: 12_000 });
          await page.waitForTimeout(300);
          await page.evaluate(() => {
            const main = document.querySelector("main#main-content");
            if (main) main.focus();
          });
          const focusStops = [];
          for (let i = 0; i < 28; i += 1) {
            await page.keyboard.press("Tab");
            const stop = await page.evaluate(probeFocus);
            if (stop.reached) focusStops.push(stop);
          }
          const distinctStops = new Set(focusStops.map((s) => `${s.tag}:${s.label}`)).size;
          const missingIndicator = focusStops.filter((s) => s.focusVisible && !s.paintsIndicator);
          const keyboardOk = distinctStops >= 8 && missingIndicator.length === 0;
          record(`keyboard@${tag}`, keyboardOk ? "pass" : "fail", {
            tabStops: focusStops.length,
            distinctStops,
            focusVisibleStops: focusStops.filter((s) => s.focusVisible).length,
            missingIndicator: missingIndicator.slice(0, 6),
            sample: focusStops.slice(0, 8).map((s) => `${s.tag}:${s.label}`),
          });

          // ---- Settings: Appearance ---------------------------------------
          const appearanceBtn = page.locator('[data-settings-section="appearance"]').first();
          await appearanceBtn.click();
          await page.waitForTimeout(450);
          const appearance = await page.evaluate(() => {
            const root = document.querySelector("[data-settings-state]");
            const themeLabels = [...document.querySelectorAll("#settings-theme-label, #settings-accent-label")]
              .map((el) => el.textContent.trim());
            const controls = [...document.querySelectorAll("[data-settings-state] select, [data-settings-state] input, [data-settings-state] button")]
              .filter((el) => {
                const cs = getComputedStyle(el);
                const r = el.getBoundingClientRect();
                return cs.display !== "none" && cs.visibility !== "hidden" && r.width > 0 && r.height > 0;
              }).length;
            return {
              variant: root?.getAttribute("data-settings-variant"),
              headingVisible: [...document.querySelectorAll("[data-settings-state] h1,[data-settings-state] h2")]
                .some((h) => /Appearance/i.test(h.textContent ?? "")),
              themeLabels,
              visibleControls: controls,
            };
          });
          const settingsOk = appearance.variant
            && appearance.themeLabels.length >= 1
            && appearance.visibleControls >= 3;
          record(`settings-appearance@${tag}`, settingsOk ? "pass" : "fail", appearance);
          await shoot(page, report, outDir, `${tag}-settings-appearance`, "settings appearance", viewport);
}
