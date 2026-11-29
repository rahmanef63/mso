// One viewport x theme pass of the Apple shell acceptance suite.
//
// Composes the per-surface suites and owns the pieces that are genuinely per-context: the
// browser context, the service-worker stub, the error collectors and the failing-request
// log. A thrown assertion is recorded as a failed check rather than losing the whole run.

import { attachErrorCollectors } from "./_os-matrix-servers.mjs";
import { runFilesChecks } from "./apple-review-suite-files.mjs";
import { runKeyboardSettingsChecks } from "./apple-review-suite-settings.mjs";
import { runPaneChecks } from "./apple-review-suite-panes.mjs";
import { runMechanismChecks } from "./apple-review-suite-mechanism.mjs";
import { runPhoneChecks } from "./apple-review-suite-phone.mjs";
import { runTargetChecks } from "./apple-review-suite-targets.mjs";
import { shoot } from "./apple-review-screenshots.mjs";

export async function runViewportSuite({
  browser, record, report, outDir, origin, fixtureState, viewport, theme, stubServiceWorker,
}) {
  const tag = `${viewport.name}-${theme}`;
  fixtureState.role = "viewer";
  fixtureState.prefs = {
    tweaks: { theme },
    quicklinks: [],
    updates: { auto: true, channel: "stable" },
    updatedAt: Date.now(),
  };

  const ctx = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    colorScheme: theme,
    deviceScaleFactor: 1,
  });
  await stubServiceWorker(ctx);
  const page = await ctx.newPage();
  const errors = attachErrorCollectors(page);
  const failedRequests = { list: [] };
  page.on("response", (response) => {
    if (response.status() >= 400) failedRequests.list.push(`${response.status()} ${new URL(response.url()).pathname}`);
  });

  const shared = { page, record, shoot, report, outDir, origin, tag, viewport, theme };

  try {
    await runFilesChecks({ ...shared, failedRequests });
    await runKeyboardSettingsChecks(shared);
    if (!viewport.phone) await runPaneChecks(shared);
    if (!viewport.phone) await runMechanismChecks(shared);
    if (viewport.phone) await runPhoneChecks(shared);
    if (viewport.phone) await runTargetChecks({ page, record, origin, tag });

    if (errors.length > 0) {
      report.pageErrors.push({ tag, errors });
      record(`page-errors@${tag}`, "fail", { errors });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    record(`harness@${tag}`, "fail", { error: message });
  } finally {
    await ctx.close();
  }
}
