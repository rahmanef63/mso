import assert from "node:assert/strict";
import { createServer } from "node:net";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { expect } from "@playwright/test";
import { launchChromium } from "./_browser-launch.mjs";
import { snapshotFixture, sourceName, destinationName } from "./_snapshot-browser-fixture.mjs";

const reservation = createServer(); reservation.listen(0, "127.0.0.1"); await once(reservation, "listening");
const port = reservation.address().port; await new Promise(resolve => reservation.close(resolve));
const base = "http://127.0.0.1:" + port;
const frontendDir = fileURLToPath(new URL("../", import.meta.url));
let output = "", browser, observedPage;
const preview = spawn(process.execPath, [frontendDir + "node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], { cwd: frontendDir, stdio: ["ignore", "pipe", "pipe"] });
preview.stdout.on("data", chunk => { output += chunk; }); preview.stderr.on("data", chunk => { output += chunk; });
try {
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) { try { ready = (await fetch(base)).ok; } catch {} if (ready) break; await delay(100); }
  assert.ok(ready, output);
  browser = await launchChromium();
  for (const colorScheme of ["light", "dark"]) for (const width of [320, 390, 768, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 1000 }, colorScheme, reducedMotion: "reduce" });
    const state = await snapshotFixture(context), page = await context.newPage(), errors = [];
    observedPage = page; page.setDefaultTimeout(15_000);
    page.on("pageerror", error => { errors.push(error.message); console.error("SNAPSHOT PAGE ERROR", error.message); });
    await page.goto(base + "/integrations");
    await page.getByRole("button", { name: "Convex snapshots", exact: true }).click();
    const panel = page.getByRole("region", { name: "Convex snapshots", exact: true });
    await expect(panel.getByRole("alert")).toContainText("unavailable");
    await panel.getByRole("button", { name: "Refresh saved snapshots" }).click();
    await expect(panel.getByRole("alert")).toHaveCount(0);
    await panel.getByLabel("Source deployment").fill(sourceName);
    await panel.getByRole("button", { name: "Export source snapshot" }).click();
    await expect(panel.getByText("2 documents, 1 file.", { exact: false })).toBeVisible();
    await panel.getByText("Table counts", { exact: true }).click();
    await expect(panel.getByText("users", { exact: true })).toBeVisible();
    await panel.getByText("Archive identity", { exact: true }).click();
    assert.ok(!(await panel.innerText()).includes("never-render-fixture"));
    await panel.getByLabel("Destination connection").selectOption("destination");
    await panel.getByLabel("Destination deployment").fill(destinationName);
    state.occupied = true;
    await panel.getByRole("button", { name: "Prepare import preview" }).click();
    await expect(panel.getByRole("alert")).toContainText("destination contains data");
    assert.equal(state.commits, 0);
    state.occupied = false;
    await panel.getByRole("button", { name: "Prepare import preview" }).click();
    const confirm = panel.getByLabel("Type " + destinationName + " to confirm the import");
    await confirm.fill("wrong");
    const submit = panel.getByRole("button", { name: "Import into " + destinationName, exact: true });
    await expect(submit).toBeDisabled();
    await confirm.fill(destinationName);
    await confirm.focus(); await page.keyboard.press("Tab");
    await expect(submit).toBeFocused();
    const outline = await submit.evaluate(node => getComputedStyle(node).outlineStyle);
    assert.notEqual(outline, "none");
    await page.keyboard.press("Enter");
    await expect(panel.getByRole("alert")).toContainText("Submission outcome needs checking");
    await expect(submit).toHaveCount(0);
    assert.equal(state.commits, 1);
    await panel.getByRole("button", { name: "Close snapshots" }).click();
    await expect(panel).toHaveCount(0);
    await page.getByRole("button", { name: "Convex snapshots", exact: true }).click();
    await expect(panel.getByText("Submission is not retryable", { exact: false })).toBeVisible();
    await expect(panel.getByRole("button", { name: "Import into " + destinationName })).toHaveCount(0);
    await page.reload();
    await page.getByRole("button", { name: "Convex snapshots", exact: true }).click();
    await expect(panel.getByLabel("Saved snapshot")).toHaveValue("source-snapshot");
    await expect(panel.getByLabel("Saved import")).toHaveValue("import-fixture");
    await expect(panel.getByRole("button", { name: "Import into " + destinationName })).toHaveCount(0);
    assert.equal(state.commits, 1, "browser reload must recover the existing job instead of submitting again");
    await panel.getByRole("button", { name: "Check import status" }).click();
    await panel.getByRole("button", { name: "Verify retention" }).click();
    await expect(panel.getByText("Verified against the source snapshot.", { exact: true })).toBeVisible();
    await panel.getByText("Table counts", { exact: true }).click();
    await panel.getByText("Archive identity", { exact: true }).click();
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    assert.equal(await panel.evaluate(node => node.scrollWidth > node.clientWidth + 1), false, "populated long names/hash must reflow at200% text");
    await page.evaluate(() => { document.documentElement.style.fontSize = "100%"; });
    await panel.getByLabel("Credential owner").selectOption("bob");
    await expect(panel.getByLabel("Saved snapshot")).toHaveValue("");
    await expect(panel.getByText(sourceName, { exact: true })).toHaveCount(0);
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    assert.equal(await panel.evaluate(node => node.scrollWidth > node.clientWidth + 1), false);
    assert.deepEqual(errors, []);
    assert.ok(state.writes.every(body => body.provider === "convex" && body.confirm === true));
    await context.close();
    console.log("PASS snapshot owner/export/occupied-destination/exact-confirm/unknown-reload/status/retention/focus/zoom: " + width + "px " + colorScheme);
  }
} catch (error) {
  if (observedPage && !observedPage.isClosed()) console.error("SNAPSHOT FIRST FAILURE", { url: observedPage.url(), text: (await observedPage.locator("body").innerText().catch(() => "unavailable")).slice(0, 5000) });
  if (observedPage && !observedPage.isClosed()) console.error("SNAPSHOT OVERFLOW", await observedPage.locator(".snapshot-panel").evaluate(panel => {
    const limit = panel.getBoundingClientRect().right;
    return [...panel.querySelectorAll("*")].filter(node => node.getBoundingClientRect().right > limit + 1).slice(0, 12)
      .map(node => ({ tag: node.tagName, id: node.id, text: node.textContent.slice(0, 45), width: node.getBoundingClientRect().width, right: node.getBoundingClientRect().right, panelRight: limit }));
  }).catch(() => []));
  throw error;
} finally { await browser?.close(); preview.kill("SIGTERM"); }
