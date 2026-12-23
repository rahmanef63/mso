// Standalone real-engine QA. Uses two process-owned synthetic loopback HTTP servers only.
// Run: node scripts/e2e/agent-browser-local-real.cjs (Playwright and its installed browser required).
// Optional: MSO_QA_ENGINE=firefox and MSO_QA_BROWSER_EXECUTABLE=/path/to/playwright-compatible-engine.
// Use MSO_QA_ACTION_TIMEOUT_MS (100..15000) to diagnose constrained CI; default 3000.
// No sign-ins, existing profiles, remote debugging endpoints, or sandbox-off mode.
"use strict";

let playwright;
try {
  playwright = require("@playwright/test");
} catch (err) {
  if (err.code !== "MODULE_NOT_FOUND") throw err;
  playwright = require("playwright");
}
const path = require("node:path"),
  { createHash } = require("node:crypto"),
  { pathToFileURL } = require("node:url"),
  { bytes, startFixture } = require("./agent-browser-local/fixture-server.cjs"),
  { actionPhases, realCases, row } = require("./agent-browser-local/real-cases.cjs");
const engine = process.env.MSO_QA_ENGINE || "chromium";
if (!["chromium", "firefox"].includes(engine)) throw Error("MSO_QA_ENGINE must be chromium or firefox");
const file = process.argv[2] || path.resolve(__dirname, "../../claude-skills/mso-camoufox/scripts/agent-session.mjs"),
  exe = process.env.MSO_QA_BROWSER_EXECUTABLE;
const actionTimeoutMs = Number(process.env.MSO_QA_ACTION_TIMEOUT_MS || 3000);
if (!Number.isInteger(actionTimeoutMs) || actionTimeoutMs < 100 || actionTimeoutMs > 15000) {
  throw new Error("MSO_QA_ACTION_TIMEOUT_MS must be an integer between 100 and 15000");
}
async function main() {
  const {
    createAgentBrowserSession
  } = await import(pathToFileURL(path.resolve(file)));
  const fixture = await startFixture();
  let browser, A, B;
  try {
    const chromiumOpts = engine === "chromium" ? {
      chromiumSandbox: true,
      args: ["--disable-background-networking", "--disable-sync", "--no-first-run"]
    } : {};
    browser = await playwright[engine].launch({
      headless: true,
      ...chromiumOpts,
      ...(exe ? {
        executablePath: exe
      } : {}),
      timeout: 30000
    });
    const opts = {
      browser,
      origins: [fixture.origin],
      controls: {
        next: {
          role: "button",
          name: "Next",
          action: "click"
        },
        query: {
          role: "textbox",
          name: "Query",
          action: "type"
        },
        get: {
          role: "link",
          name: "Download",
          action: "download"
        },
        slow: {
          role: "button",
          name: "Delayed",
          action: "click"
        }
      },
      timeoutMs: actionTimeoutMs
    };
    A = await createAgentBrowserSession(opts);
    B = await createAgentBrowserSession(opts);
    await realCases({ browser, A, B, ...fixture });
    console.log(JSON.stringify({
      suite: "Native adapter on a real browser engine; controlled loopback only, not the live host",
      engine: engine + " " + browser.version(),
      actionTimeoutMs,
      actionPhases,
      expectedBytes: bytes.length,
      expectedHash: createHash("sha256").update(bytes).digest("hex"),
      passed: row.filter(r => r.result === "PASS").length,
      total: row.length,
      rows: row
    }, null, 2));
    if (row.some(i => i.result !== "PASS")) process.exitCode = 1;
  } finally {
    await A?.operator?.close?.().catch(() => {});
    await B?.operator?.close?.().catch(() => {});
    await browser?.close().catch(() => {});
    await fixture.close();
  }
}
main().catch(e => {
  console.error(e.stack || e);
  process.exitCode = 2;
});
