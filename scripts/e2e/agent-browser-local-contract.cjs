// Offline contract tests using a synthetic Playwright boundary. No engine or network.
// Run from the repo: node scripts/e2e/agent-browser-local-contract.cjs
"use strict";

const path = require("node:path"),
  { pathToFileURL } = require("node:url"),
  contractCases = require("./agent-browser-local/contract-cases.cjs"),
  lifecycleCases = require("./agent-browser-local/contract-lifecycle-cases.cjs"),
  { config, origin, rows } = require("./agent-browser-local/contract-harness.cjs"),
  { Browser } = require("./agent-browser-local/fake-browser.cjs");
const input = process.argv[2] || path.resolve(__dirname, "../../claude-skills/mso-camoufox/scripts/agent-session.mjs");
async function main() {
  const {
    createAgentBrowserSession
  } = await import(pathToFileURL(path.resolve(input)));
  const observed = new Browser();
  const opts = {
    browser: observed,
    origins: [origin],
    controls: config,
    timeoutMs: 500
  };
  let A, B;
  try {
    A = await createAgentBrowserSession(opts);
    B = await createAgentBrowserSession(opts);
    const state = await contractCases({ A, B, observed });
    await lifecycleCases({ A, B, observed, ...state });
  } finally {
    await A?.operator.close();
    await B?.operator.close();
  }
  const passed = rows.filter(x => x.result === "PASS").length;
  console.log(JSON.stringify({
    suite: "actual agent-session.mjs on independent synthetic Playwright adapter; no real engine/host",
    passed,
    total: rows.length,
    rows
  }, null, 2));
  if (passed !== rows.length) process.exitCode = 1;
}
main().catch(e => {
  console.error(String(e?.stack || e));
  process.exitCode = 2;
});
