import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { launchChromium } from "./_browser-launch.mjs";

// Settings -> Browser backup, driven in a real browser with virtual files.
//
// Nothing here touches a real backup, profile or settings surface: the page runs
// on its own fixture origin, `localStorage` is a Map installed by the fixture
// main.ts, the picked files are buffers handed to the file input, outbound
// requests are aborted, and the confirm button is only ever counted, never
// clicked. The question is narrow: after a good file is staged, does a refused
// second file leave that staged file visible, and is the refused name kept out
// of the "what will be imported" sentence?

async function freePort() {
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  await new Promise((r) => probe.close(r));
  return port;
}

const GOOD = JSON.stringify({
  kind: "mso.browser-prefs",
  schema: 1,
  appVersion: "sha-fixture",
  exportedAt: "2026-12-08T09:00:00.000Z",
  keys: { "mso.shell.accent": "#333333" },
});

const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const server = spawn(
  process.execPath,
  [
    "node_modules/vite/bin/vite.js",
    "--config", "tests/browser-backup-fixture/vite.config.mjs",
    "--host", "127.0.0.1",
    "--port", String(port),
    "--strictPort",
    "--logLevel", "warn",
  ],
  { cwd: process.cwd(), stdio: ["ignore", "pipe", "pipe"] },
);
let serverLog = "";
server.stdout.on("data", (b) => { serverLog += b; });
server.stderr.on("data", (b) => { serverLog += b; });

async function waitForServer() {
  for (let i = 0; i < 120; i++) {
    try {
      const res = await fetch(base, { redirect: "manual" });
      if (res.status < 500) return;
    } catch { /* not up yet */ }
    await delay(500);
  }
  throw new Error(`fixture server did not start. log:\n${serverLog.slice(-2000)}`);
}

let browser;
const passed = [];
try {
  await waitForServer();
  browser = await launchChromium();
  const page = await browser.newPage();
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));

  // Every request must stay on the fixture origin. Anything else is aborted and
  // reported, so "this run never called out" is measured rather than assumed.
  const foreign = [];
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    if (url.startsWith(base)) return route.continue();
    foreign.push(url);
    return route.abort();
  });

  await page.goto(`${base}/index.html`);
  await page.waitForSelector("[data-slot=browser-backup]");

  const store = () => page.evaluate(() => window.__msoBackupHarness.snapshot());
  const writes = () => page.evaluate(() => window.__msoBackupHarness.writes);
  const navMark = () => page.evaluate(() => window.__msoBackupHarness.navMark);
  const cardText = () => page.locator("[data-slot=browser-backup]").innerText();
  const input = page.locator("[data-slot=browser-backup] input[type=file]");
  // The confirm box also carries role="alert"; the refusal is the feedback line.
  const errorBox = page.locator("[data-slot=browser-backup] .feedback.error");

  // The storage override is the isolation guarantee; if it silently failed the
  // run would be exercising the browser profile instead, so check it first.
  assert.equal(await page.evaluate(() => window.__msoBackupHarness.storageOverridden), true,
    "in-memory localStorage override must be active");
  assert.deepEqual(await store(), {
    "mso.shell.accent": "#111111", "mso.shell.boldText": "false", "mso.shell.textSize": "50",
  });
  passed.push("fixture: in-memory storage installed before mount, seeded with three preferences");

  const mark = await navMark();

  // 1. A valid virtual file is staged: the confirm box names it and no write has
  //    happened yet. The confirm button is counted, never clicked.
  await input.setInputFiles({
    name: "good-backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(GOOD, "utf8"),
  });
  await page.waitForFunction(
    () => document.querySelector("[data-slot=browser-backup]")?.textContent?.includes("good-backup.json holds"),
    null,
    { timeout: 10_000 },
  );
  let text = await cardText();
  assert.match(text, /good-backup\.json holds 1 preference from MSO sha-fixture/);
  assert.match(text, /The preferences in this file replace yours/);
  assert.equal(await page.getByRole("button", { name: "Replace and reload" }).count(), 1);
  assert.equal(await errorBox.count(), 0, "a staged file is not an error");
  assert.deepEqual(await writes(), [], "staging must not write");
  assert.equal((await store())["mso.shell.accent"], "#111111");
  passed.push("valid mock: confirm box names good-backup.json, zero writes, no error");

  // 2. A refused virtual file: visible error, the staged file survives, and the
  //    refused name is never presented as the import target.
  await input.setInputFiles({
    name: "broken-backup.json",
    mimeType: "application/json",
    buffer: Buffer.from("{not json at all", "utf8"),
  });
  await page.waitForFunction(
    () => document.querySelector("[data-slot=browser-backup] .feedback.error")?.textContent?.includes("Not valid JSON"),
    null,
    { timeout: 10_000 },
  );
  const alert = (await errorBox.first().textContent()) ?? "";
  assert.match(alert, /Not valid JSON\./);
  assert.match(alert, /good-backup\.json is still waiting to be imported/);

  text = await cardText();
  // The import target is still the good file.
  assert.match(text, /good-backup\.json holds 1 preference/);
  assert.equal(await page.getByRole("button", { name: "Replace and reload" }).count(), 1);
  // The refused file is not shown as the file that would be imported.
  assert.doesNotMatch(text, /broken-backup\.json/);
  assert.doesNotMatch(text, /broken-backup\.json holds/);
  // Still nothing written, still no reload, still on the seeded values.
  assert.deepEqual(await writes(), [], "a refused file must not write");
  assert.equal((await store())["mso.shell.accent"], "#111111");
  assert.equal(await navMark(), mark, "a refused file must not reload the page");
  passed.push("invalid mock: error names both files, staged target stays, refused name absent, no write or reload");

  // 3. No request left the fixture origin, and the page raised nothing.
  assert.deepEqual(foreign, [], `foreign requests: ${foreign.join(", ")}`);
  assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join("; ")}`);
  passed.push("isolation: zero foreign requests, zero page errors");

  for (const line of passed) console.log(`PASS ${line}`);
  console.log(`PASS browser backup checks: ${passed.length}/4`);
} finally {
  await browser?.close().catch(() => {});
  server.kill("SIGTERM");
  await Promise.race([once(server, "exit"), delay(5000)]);
}
