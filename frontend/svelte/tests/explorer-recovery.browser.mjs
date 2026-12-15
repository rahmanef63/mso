import assert from "node:assert/strict";
import { createServer } from "node:net";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { readFile } from "node:fs/promises";
import { expect } from "@playwright/test";
import { launchChromium } from "./_browser-launch.mjs";

// Explorer recovery for an artifact that was removed between listing and opening, plus keyboard
// operation and the empty state after the stale entry is dropped. Owner route only, synthetic data.
const reservation = createServer();
reservation.listen(0, "127.0.0.1");
await once(reservation, "listening");
const port = reservation.address().port;
await new Promise(resolve => reservation.close(resolve));
const base = "http://127.0.0.1:" + port;
const server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  stdio: ["ignore", "pipe", "pipe"],
});
let output = "", browser, observed;
server.stdout.on("data", chunk => { output += chunk; });
server.stderr.on("data", chunk => { output += chunk; });

const date = "2026-12-07T01:00:00.000Z";
const owner = { authenticated: true, deviceId: "explorer-owner", deviceLabel: "Owner fixture", role: "owner" };
const report = { id: "res_report", filename: "report.json", kind: "report", project: "checks", feature: "Removed report",
  createdAt: date, bytes: 900, sessionId: "20261207_010000_aaaaaaaa", sessionName: "research", sessionTitle: "Morning report", source: "mcp" };
const present = { ...report, id: "res_live", filename: "live.json", feature: "Present report" };
const htmlInside = { ...report, id: "res_html_body", filename: "html-body.json", feature: "Report about a page" };
const fallback = { ...report, id: "res_fallback", filename: "fallback.json", feature: "Fallback page" };

async function installFixture(context) {
  let removed = false;
  await context.route("**/api/**", async route => {
    const request = route.request(), url = new URL(request.url()), query = url.searchParams;
    const respond = json => route.fulfill({ json });
    if (url.pathname === "/api/auth/me") return respond(owner);
    if (url.pathname === "/api/v1/sys/stats") return respond({ cpu: { pct: 12, cores: 4 },
      mem: { used: 1024 ** 3, total: 4 * 1024 ** 3 }, disk: { used: 2 * 1024 ** 3, total: 8 * 1024 ** 3 }, uptime: 100 });
    if (url.pathname === "/api/v1/agent-sessions" && query.get("view") === "resources") {
      if (query.has("artifact")) {
        // A genuine report whose body contains HTML: content type is still application/json.
        if (query.get("artifact") === "res_html_body") {
          return route.fulfill({ body: JSON.stringify({ result: "<html><body>rendered</body></html>" }), headers: { "Content-Type": "application/json", "Content-Disposition": 'attachment; filename="html-body.json"' } });
        }
        // A 200 with the SPA's HTML: nothing behind the artifact id, must not be saved.
        if (query.get("artifact") === "res_fallback") {
          return route.fulfill({ status: 200, headers: { "Content-Type": "text/html; charset=utf-8" }, body: "<!doctype html><html><body>mso app</body></html>" });
        }
        if (query.get("artifact") === "res_live") {
          return route.fulfill({ body: '{"result":"still here"}', headers: { "Content-Type": "application/json", "Content-Disposition": 'attachment; filename="live.json"' } });
        }
        // Removed between list and open: the API 404s, and a raw navigation gets the HTML fallback.
        if (query.get("mode") === "preview") return route.fulfill({ status: 404, json: { error: "resource_not_found" } });
        return route.fulfill({ status: 200, headers: { "Content-Type": "text/html" }, body: "<!doctype html><html><body>fallback</body></html>" });
      }
      return respond({ resources: removed ? [present, htmlInside, fallback] : [report, present, htmlInside, fallback], unavailableSources: 0, nextBefore: null });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  return { setRemoved: () => { removed = true; } };
}

try {
  let ready = false;
  for (const deadline = Date.now() + 30_000; Date.now() < deadline;) {
    try { ready = (await fetch(base)).ok; } catch { /* Preview starting */ }
    if (ready) break;
    await delay(100);
  }
  assert.ok(ready, output);
  browser = await launchChromium();

  for (const [width, height] of [[1440, 900], [390, 844]]) {
    const context = await browser.newContext({ viewport: { width, height }, colorScheme: "dark", reducedMotion: "reduce", acceptDownloads: true });
    const fixture = await installFixture(context);
    const page = observed = await context.newPage(), errors = [], downloads = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("download", download => downloads.push(download.suggestedFilename()));
    await page.goto(base + "/explorer");
    const explorer = page.getByRole("region", { name: "Explorer" });
    await explorer.getByRole("button", { name: /Present report/ }).waitFor({ timeout: 15_000 });

    // Present artifact still downloads its real bytes.
    const presentRow = explorer.getByRole("button", { name: /Present report/ });
    await presentRow.press("Enter");
    const closePreview = explorer.getByRole("button", { name: "Close preview" });
    await expect(closePreview).toBeFocused();
    await closePreview.press("Enter");
    await expect(presentRow).toBeFocused();
    await presentRow.click();
    const [live] = await Promise.all([page.waitForEvent("download"), explorer.getByRole("link", { name: "Download" }).click()]);
    const livePath = await live.path();
    assert.equal(live.suggestedFilename(), "live.json");
    assert.equal(livePath ? (await readFile(livePath, "utf8")) : "", '{"result":"still here"}');

    // A report about a web page keeps its HTML in the body and must still download.
    await explorer.getByRole("button", { name: /Report about a page/ }).click();
    const [htmlDownload] = await Promise.all([page.waitForEvent("download"), explorer.getByRole("link", { name: "Download" }).click()]);
    assert.equal(htmlDownload.suggestedFilename(), "html-body.json");
    const htmlPath = await htmlDownload.path();
    assert.deepEqual(JSON.parse(htmlPath ? await readFile(htmlPath, "utf8") : "{}"), { result: "<html><body>rendered</body></html>" });

    // A 200 text/html response is the SPA fallback, never an artifact: no file, error shown.
    await explorer.getByRole("button", { name: /Fallback page/ }).click();
    downloads.length = 0;
    await explorer.getByRole("link", { name: "Download" }).click();
    await expect(explorer.getByRole("alert")).toHaveText("This resource has expired or is unavailable.");
    assert.deepEqual(downloads, [], "a 200 HTML fallback must not be saved as an artifact");

    // Removed artifact: keyboard open, error, no file saved, recovery offered.
    await explorer.getByRole("button", { name: /Removed report/ }).focus();
    assert.ok((await page.evaluate(() => document.activeElement?.textContent ?? "")).includes("Removed report"));
    await page.keyboard.press("Enter");
    await expect(explorer.getByRole("alert")).toHaveText("This resource has expired or is unavailable.");
    await expect(explorer.getByText(/This entry is stale/)).toBeVisible();
    downloads.length = 0;
    await explorer.getByRole("link", { name: "Download" }).focus();
    await page.keyboard.press("Enter");
    await expect(explorer.getByRole("alert")).toHaveText("This resource has expired or is unavailable.");
    assert.deepEqual(downloads, [], "a removed artifact must not be saved as a file");

    // Recovery: refresh drops the stale entry and keeps the present one accessible.
    fixture.setRemoved();
    await explorer.getByRole("button", { name: "Refresh list" }).click();
    await expect(explorer.getByRole("button", { name: /Removed report/ })).toHaveCount(0);
    await expect(explorer.getByRole("button", { name: /Present report/ })).toBeVisible();
    await expect(explorer.getByRole("button", { name: /Report about a page/ })).toBeVisible();
    assert.deepEqual(errors, []);
    await page.screenshot({ path: `/tmp/opencode/task-ws/explorer-recovery-${width}.png` });
    console.log(`PASS Explorer missing artifact recovery + keyboard: ${width}x${height}`);
    await context.close();
  }

  // Empty state after the last artifact disappears.
  const emptyCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: "light", reducedMotion: "reduce" });
  await emptyCtx.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    const respond = json => route.fulfill({ json });
    if (url.pathname === "/api/auth/me") return respond(owner);
    if (url.pathname === "/api/v1/sys/stats") return respond({ cpu: { pct: 12, cores: 4 }, mem: { used: 1024 ** 3, total: 4 * 1024 ** 3 }, disk: { used: 2 * 1024 ** 3, total: 8 * 1024 ** 3 }, uptime: 100 });
    if (url.pathname === "/api/v1/agent-sessions") return respond({ resources: [], unavailableSources: 0, nextBefore: null });
    return route.fulfill({ status: 404, json: {} });
  });
  const emptyPage = await emptyCtx.newPage();
  await emptyPage.goto(base + "/explorer");
  await expect(emptyPage.getByText(/No resources yet/)).toBeVisible();
  assert.equal(await emptyPage.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await emptyPage.screenshot({ path: "/tmp/opencode/task-ws/explorer-empty-390.png" });
  await emptyCtx.close();
  console.log("PASS Explorer empty state 390");
} catch (error) {
  if (observed && !observed.isClosed()) console.error("First failure", observed.url(), (await observed.locator("body").innerText()).slice(0, 3000));
  throw error;
} finally {
  await browser?.close();
  server.kill("SIGTERM");
}
