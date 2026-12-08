import assert from "node:assert/strict";
import { createServer } from "node:net";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { expect } from "@playwright/test";
import { launchChromium } from "./_browser-launch.mjs";
import { installFixture, openEditor } from "./_scheduler-conflict-fixture.mjs";

// A revision race on a cadence edit must never overwrite the other editor silently. Recovery is
// two deliberate steps: reload (read-only) then an explicit save. Scenarios: unrelated graph
// revision, the same schedule's cadence changed, a second stale conflict, and deletion meanwhile.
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
    // --- A: the graph moved for an unrelated reason; this schedule's cadence is unchanged.
    {
      const context = await browser.newContext({ viewport: { width, height }, colorScheme: "dark", reducedMotion: "reduce" });
      const fixture = await installFixture(context, "unrelated");
      const page = observed = await context.newPage(), errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(base + "/task-scheduler");
      const { scheduler, form } = await openEditor(page);
      fixture.raceGraphChange();
      await form.getByRole("button", { name: "Save cadence" }).click();

      await expect(form.getByRole("alert")).toHaveText("This schedule changed on the server after you opened the editor. Your values are kept.");
      await expect(form.getByLabel("Minutes between runs")).toHaveValue("45");
      const reload = form.getByRole("button", { name: "Reload latest cadence" });
      assert.equal(await reload.evaluate(el => el === document.activeElement), true, "reload must take focus after a conflict");
      assert.equal(fixture.posts().length, 1, "a conflict must not be retried automatically");

      await reload.click();
      await expect(form.getByText(/The saved cadence is unchanged/)).toBeVisible();
      await expect(form.getByText("Daily at 08:00 (Asia/Jakarta)")).toBeVisible();
      assert.equal(fixture.posts().length, 1, "reloading must not save anything");
      const reloadedRevision = fixture.revision();
      await page.screenshot({ path: `/tmp/opencode/task-ws/conflict-unrelated-${width}.png` });
      const save = form.getByRole("button", { name: "Save my values" });
      assert.equal(await save.evaluate(el => el === document.activeElement), true, "explicit save must take focus after reload");

      await save.click();
      await expect(scheduler.getByText("Schedule cadence updated.")).toBeVisible();
      await expect(scheduler.getByText("Every 45 minutes", { exact: true })).toBeVisible();
      const posts = fixture.posts();
      assert.equal(posts.length, 2);
      assert.equal(posts[0].revision, "r1", "the first save used the revision the editor opened with");
      assert.equal(posts[1].revision, reloadedRevision, "the explicit save uses the revision the reload returned");
      assert.notEqual(posts[1].revision, "r1");
      assert.deepEqual(posts[1].config, { mode: "interval", everyMinutes: 45 });
      assert.deepEqual(errors, []);
      console.log(`PASS unrelated revision: reload then explicit save (${width}x${height})`);
      await context.close();
    }

    // --- B: the other editor changed THIS schedule's cadence. Never overwrite without review.
    {
      const context = await browser.newContext({ viewport: { width, height }, colorScheme: "dark", reducedMotion: "reduce" });
      const fixture = await installFixture(context, "changed");
      const page = observed = await context.newPage(), errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(base + "/task-scheduler");
      const { scheduler, form } = await openEditor(page);
      fixture.raceGraphChange();
      await form.getByRole("button", { name: "Save cadence" }).click();
      await form.getByRole("button", { name: "Reload latest cadence" }).click();

      await expect(form.getByText(/Another editor saved a different cadence/)).toBeVisible();
      await expect(form.getByText("Daily at 09:00 (Asia/Jakarta)")).toBeVisible();
      await expect(form.getByText(/Saving your values will replace the cadence shown above/)).toBeVisible();
      await expect(form.getByLabel("Minutes between runs")).toHaveValue("45");
      assert.equal(fixture.posts().length, 1, "a changed cadence must not be overwritten by the reload");

      await page.screenshot({ path: `/tmp/opencode/task-ws/conflict-changed-${width}.png` });
      await form.getByRole("button", { name: "Save my values" }).click();
      await expect(scheduler.getByText("Schedule cadence updated.")).toBeVisible();
      assert.deepEqual(fixture.posts()[1].config, { mode: "interval", everyMinutes: 45 });
      assert.deepEqual(errors, []);
      console.log(`PASS changed cadence: shown before an explicit replace (${width}x${height})`);
      await context.close();
    }

    // --- C: reload cannot read the newer revision, and the preview is down. No false claims.
    {
      const context = await browser.newContext({ viewport: { width, height }, colorScheme: "dark", reducedMotion: "reduce" });
      const fixture = await installFixture(context, "unavailable");
      const page = observed = await context.newPage(), errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(base + "/task-scheduler");
      const { scheduler, form } = await openEditor(page);
      fixture.raceGraphChange();
      await form.getByRole("button", { name: "Save cadence" }).click();
      await form.getByRole("button", { name: "Reload latest cadence" }).waitFor();

      fixture.setDown(true);
      await form.getByRole("button", { name: "Reload latest cadence" }).click();
      await expect(form.getByText(/Could not read the newer revision/)).toBeVisible();
      // Nothing was read, so nothing may be presented as the newer cadence, and no save is offered.
      await expect(form.getByText(/saved cadence is unchanged|Another editor saved/)).toHaveCount(0);
      await expect(form.getByRole("button", { name: "Save my values" })).toHaveCount(0);
      await expect(form.getByRole("button", { name: "Reload latest cadence" })).toBeVisible();
      await expect(form.getByLabel("Minutes between runs")).toHaveValue("45");
      // The preview failure must not be reported as "no further run".
      await expect(scheduler.getByText("Next run preview is unavailable. Refresh to try again.").first()).toBeVisible();
      await expect(scheduler.getByText("No further run for this cadence.")).toHaveCount(0);
      assert.equal(fixture.posts().length, 1, "a failed reload must not write");

      // Recovering: once the service is back, the same button reads and shows the cadence.
      fixture.setDown(false);
      await form.getByRole("button", { name: "Reload latest cadence" }).click();
      await expect(form.getByRole("button", { name: "Save my values" })).toBeVisible();
      await expect(form.getByText(/The saved cadence is unchanged/)).toBeVisible();
      assert.deepEqual(errors, []);
      console.log(`PASS unreadable reload stays honest and recovers (${width}x${height})`);
      await context.close();
    }

    // --- D: the revision moves again after reload, and the schedule is deleted meanwhile.
    {
      const context = await browser.newContext({ viewport: { width, height }, colorScheme: "dark", reducedMotion: "reduce" });
      const fixture = await installFixture(context, "double");
      const page = observed = await context.newPage(), errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(base + "/task-scheduler");
      const { scheduler, form } = await openEditor(page);
      fixture.raceGraphChange();
      await form.getByRole("button", { name: "Save cadence" }).click();
      await form.getByRole("button", { name: "Reload latest cadence" }).click();
      await expect(form.getByRole("button", { name: "Save my values" })).toBeVisible();

      // Saving now loses the race again: back to review, values intact, nothing written.
      await form.getByRole("button", { name: "Save my values" }).click();
      await expect(form.getByRole("button", { name: "Reload latest cadence" })).toBeVisible();
      await expect(form.getByLabel("Minutes between runs")).toHaveValue("45");
      assert.equal(await scheduler.getByText("Schedule cadence updated.").count(), 0);

      // The schedule disappears before the next reload: editor closes with an explicit message.
      fixture.dropSchedule();
      await form.getByRole("button", { name: "Reload latest cadence" }).click();
      await expect(scheduler.locator("form.cadence-form")).toHaveCount(0);
      await expect(scheduler.getByRole("alert").first()).toContainText(/deleted by someone else/);
      assert.deepEqual(errors, []);
      console.log(`PASS second conflict then deletion (${width}x${height})`);
      await context.close();
    }
  }

  // --- D: an ordinary save with no race still works and shows the new cadence.
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "light", reducedMotion: "reduce" });
    await installFixture(context, "unrelated");
    const page = observed = await context.newPage();
    await page.goto(base + "/task-scheduler");
    const { scheduler, form } = await openEditor(page);
    await form.getByRole("button", { name: "Save cadence" }).click();
    await expect(scheduler.getByText("Schedule cadence updated.")).toBeVisible();
    await expect(scheduler.getByText("Every 45 minutes", { exact: true })).toBeVisible();
    await expect(scheduler.getByRole("alert")).toHaveCount(0);
    console.log("PASS normal save without a race");
    await context.close();
  }
} catch (error) {
  if (observed && !observed.isClosed()) console.error("First failure", observed.url(), (await observed.locator("body").innerText()).slice(0, 3000));
  throw error;
} finally {
  await browser?.close();
  server.kill("SIGTERM");
}
