/**
 * Audit: a failed Convex snapshot load must report failure, not an empty vault,
 * and must not throw away what the operator already typed.
 *
 * Stubbed API only: no provider call, no Convex call, no credential.
 *
 * Run from frontend/svelte: node tests/convex-snapshot-failure.browser.mjs
 */
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { expect } from "@playwright/test";
import { launchChromium } from "./_browser-launch.mjs";
import { mkdirSync } from "node:fs";

const OUT = "/tmp/opencode/shots";
mkdirSync(OUT, { recursive: true });

const reservation = createServer();
reservation.listen(0, "127.0.0.1");
await once(reservation, "listening");
const port = reservation.address().port;
await new Promise((resolve) => reservation.close(resolve));
const base = "http://127.0.0.1:" + port;
const frontendDir = fileURLToPath(new URL("../", import.meta.url));

let output = "";
const preview = spawn(process.execPath,
  [frontendDir + "node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: frontendDir, stdio: ["ignore", "pipe", "pipe"] });
preview.stdout.on("data", (c) => { output += c; });
preview.stderr.on("data", (c) => { output += c; });

const now = Date.now();
const conn = (user, provider, id, label, authMethod) => ({
  user, id, label, provider, source: "direct", authMethod, scope: "account",
  isDefault: true, missing: [], state: "verified", verifiedAt: now, lastCheckResult: null, lastCheckDetail: null,
});
const catalog = { catalog: [{
  id: "convex", title: "Convex", description: "One provider, both deployment kinds",
  sources: [{ id: "direct", label: "MSO direct", methods: [
    { id: "team", label: "Convex Cloud · team access token", scope: "account", fields: [] },
  ] }],
}] };
const owners = [{ id: "alice", label: "Alice", isDefault: true, connectionCount: 1 }];

let browser;
try {
  let ready = false;
  for (let attempt = 0; attempt < 120; attempt++) {
    try { ready = (await fetch(base)).ok; } catch {}
    if (ready) break;
    await delay(100);
  }
  assert.ok(ready, output);

  browser = await launchChromium();
  for (const width of [390, 1440]) {
    // failList: makes the snapshot list call fail once, then succeed.
    const state = { failList: false, failSources: false };
    const context = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion: "reduce" });
    await context.route("**/api/**", async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const send = (v, s = 200) => route.fulfill({ status: s, contentType: "application/json", body: JSON.stringify(v) });
      if (url.pathname === "/api/auth/me") return send({ authenticated: true, deviceId: "fixture-device-1234", deviceLabel: "Owner console", role: "owner" });
      if (url.pathname === "/api/v1/sys/stats") return send({ cpu: { pct: 12, cores: 4 }, mem: { used: 1e9, total: 4e9 }, disk: { used: 1e9, total: 8e9 }, uptime: 100 });
      if (url.pathname !== "/api/v1/integrations") return send({});
      if (url.searchParams.get("view") === "catalog") return send(catalog);
      if (req.method() === "POST") {
        const body = req.postDataJSON();
        if (body?.operation === "convex.snapshot.list") {
          if (state.failList) { state.failList = false; return send({ error: "temporarily_unavailable" }, 503); }
          return send({ identity: {}, result: { snapshots: [], imports: [] } });
        }
        return send({ ok: true, result: {} });
      }
      const user = url.searchParams.get("user") ?? "alice";
      if (url.searchParams.get("view") === "snapshot" && state.failSources) {
        state.failSources = false;
        return send({ error: "temporarily_unavailable" }, 503);
      }
      return send({ version: 2, user, resolution: "explicit", users: owners, bindings: {}, variables: {},
        connections: [conn("alice", "convex", "team-token", "Team token", "team")] });
    });

    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(20_000);
    await page.goto(base + "/integrations");
    await page.locator("#integrations-title").waitFor();
    await page.getByRole("button", { name: "Convex snapshots", exact: true }).click();
    const panel = page.getByRole("region", { name: "Convex snapshots", exact: true });
    await panel.waitFor();
    await expect(panel.getByLabel("Source deployment")).toBeVisible();

    // Operator types a destination/source name before refreshing.
    await panel.getByLabel("Source deployment").fill("typed-deployment");

    // A refresh now fails.
    state.failList = true;
    await panel.getByRole("button", { name: "Refresh saved snapshots" }).click();
    await expect(panel.getByRole("alert")).toBeVisible();

    // A failure is not an empty vault, and the typed name must survive.
    const body = await panel.innerText();
    await page.screenshot({ path: `${OUT}/convex-failure-${width}.png`, fullPage: true });
    assert.doesNotMatch(body, /No Convex Cloud management connections are available/,
      "a failed load must not be reported as 'no connections'");
    assert.equal(await panel.getByLabel("Source deployment").inputValue(), "typed-deployment",
      "the typed source deployment must survive a failed refresh so retry can be pressed without retyping");

    // Retry succeeds and the typed value is still there.
    await panel.getByRole("button", { name: "Refresh saved snapshots" }).click();
    await expect(panel.getByRole("alert")).toHaveCount(0);
    assert.equal(await panel.getByLabel("Source deployment").inputValue(), "typed-deployment",
      "the typed value must persist through a successful retry");

    // Connection read failure: this must also read as a failure, never as an empty vault.
    state.failSources = true;
    await panel.getByRole("button", { name: "Refresh saved snapshots" }).click();
    await expect(panel.getByRole("alert")).toBeVisible();
    const afterSourcesFailure = await panel.innerText();
    await page.screenshot({ path: `${OUT}/convex-sources-failure-${width}.png`, fullPage: true });
    assert.doesNotMatch(afterSourcesFailure, /No Convex Cloud management connections are available/,
      "a failed connection read must not be reported as 'this owner has no connections'");
    assert.doesNotMatch(afterSourcesFailure, /need a management credential/,
      "a failed connection read must not be reported as a missing-management-credential finding");

    assert.deepEqual(errors, [], `page errors: ${errors.join("; ")}`);
    await context.close();
    console.log(`PASS width=${width} failure reported as failure, typed form preserved, retry works`);
  }
} finally {
  await browser?.close();
  preview.kill("SIGTERM");
}
console.log("screenshots:", OUT);
