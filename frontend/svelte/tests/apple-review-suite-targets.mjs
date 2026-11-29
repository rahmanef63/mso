// Phone-only: principal hit targets must be at least 44px in both dimensions.
//
// Asserted on the rendered rects, not on a stylesheet value, because a control can carry
// min-height in CSS and still be shrunk by its container.

import { waitWorkspaceReady } from "./_os-matrix-servers.mjs";
import { probePrincipalTargets } from "./apple-review-probes-utils.mjs";
import { PRINCIPAL_TARGETS } from "./apple-review-config.mjs";

export async function runTargetChecks({ page, record, origin, tag }) {
  await page.goto(`${origin}/files/home/demo`, { waitUntil: "domcontentloaded" });
  await waitWorkspaceReady(page);
  await page.locator('[data-files-state="ready"]').first().waitFor({ state: "visible", timeout: 12_000 });
  await page.waitForTimeout(300);
  const targets = await page.evaluate(probePrincipalTargets, PRINCIPAL_TARGETS);
  const small = targets.total > 0 && targets.undersized.length === 0;
  record(`targets@${tag}`, small ? "pass" : "fail", {
    total: targets.total,
    undersized: targets.undersized.slice(0, 10),
    undersizedCount: targets.undersized.length,
  });
}
