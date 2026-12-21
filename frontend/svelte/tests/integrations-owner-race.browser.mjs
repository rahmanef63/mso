/**
 * Create-vs-edit safety when the owner changes mid-submit.
 *
 * Stubbed API only: no provider call, no credential, no Convex call.
 *
 * Asserts, at 390 and 1440:
 *   1. the create button is disabled with no connection id;
 *   2. while the create POST is in flight the button is disabled and reads
 *      "Working...";
 *   3. switching owner mid-flight does not issue a late cross-owner fetch and
 *      does not move the console back to the submitting owner;
 *   4. a failed create surfaces an alert and re-enables the button.
 *
 * Run from frontend/svelte: node tests/integrations-owner-race.browser.mjs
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

const conn = (user, provider, id, label) => ({
  user, id, label, provider, source: "direct", authMethod: "direct", scope: "account",
  isDefault: true, missing: [], state: "verified", verifiedAt: 1763700000000,
  lastCheckResult: null, lastCheckDetail: null,
});
const OWNERS = [
  { id: "alice", label: "Alice", isDefault: true, connectionCount: 1 },
  { id: "bob", label: "Bob", isDefault: false, connectionCount: 1 },
];
const ROWS = { alice: conn("alice", "github", "alice-gh", "Alice GitHub"), bob: conn("bob", "stripe", "bob-stripe", "Bob Stripe") };
const catalog = { catalog: [
  { id: "github", title: "GitHub", description: "Repositories", sources: [{ id: "direct", label: "MSO direct", methods: [{ id: "direct", label: "Token", scope: "account", fields: [] }] }] },
  { id: "stripe", title: "Stripe", description: "Payments", sources: [{ id: "direct", label: "MSO direct", methods: [{ id: "direct", label: "Key", scope: "account", fields: [] }] }] },
] };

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
    const state = { holdCreate: false, createStatus: 200, release: null, bodies: [] };
    const gets = [];
    const context = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion: "reduce" });
    await context.route("**/api/**", async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const send = (v, s = 200) => route.fulfill({ status: s, contentType: "application/json", body: JSON.stringify(v) });
      if (url.pathname === "/api/auth/me") return send({ authenticated: true, deviceId: "fixture-device-1234", deviceLabel: "Owner console", role: "owner" });
      if (url.pathname === "/api/v1/sys/stats") return send({ cpu: { pct: 12, cores: 4 }, mem: { used: 1e9, total: 4e9 }, disk: { used: 1e9, total: 8e9 }, uptime: 100 });
      if (url.pathname === "/api/v1/infra/setup") return send({ token: "a".repeat(43), setup: { title: "Stripe", method: "direct", label: "Stripe", user: "bob", connection: "bob-new", source: "direct", authMethod: "direct", scope: "account", expiresAt: Date.now() + 60000, fields: [], guidance: { steps: [] } } });
      if (url.pathname !== "/api/v1/integrations") return send({});
      if (url.searchParams.get("view") === "catalog") return send(catalog);
      if (req.method() === "POST") {
        if (url.pathname === "/api/v1/integrations") state.bodies.push(req.postDataJSON());
        if (state.holdCreate) await new Promise((resolve) => { state.release = resolve; });
        if (state.createStatus !== 200) return send({ error: "create_failed" }, state.createStatus);
        return send({ ok: true, action: "connection.create" });
      }
      const user = url.searchParams.get("user") ?? "alice";
      gets.push(user);
      return send({ version: 2, user, resolution: url.searchParams.get("user") ? "explicit" : "default",
        users: OWNERS, bindings: [], variables: {}, connections: ROWS[user] ? [ROWS[user]] : [] });
    });

    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(20_000);
    await page.goto(base + "/integrations");
    const owners = page.getByRole("group", { name: "Credential owner" });
    await page.locator("#integrations-title").waitFor();
    await owners.getByRole("button", { name: /\bBob\b/ }).click();
    await expect(page.getByText(/Showing Bob\./, { exact: false })).toBeVisible();
    await page.locator("li.int-card", { hasText: "Stripe" }).getByRole("button", { name: /Stripe/ }).click();
    const detail = page.getByRole("region", { name: /Stripe/ });
    await detail.waitFor();

    // 1. Disabled without a connection id.
    const create = detail.getByRole("button", { name: "Create and configure" });
    assert.equal(await create.isDisabled(), true, "create must be disabled before a connection id is entered");

    // 2. Pending state.
    await detail.getByLabel(/connection id/i).fill("bob-new");
    state.holdCreate = true;
    await create.click();
    const working = detail.getByRole("button", { name: "Working..." });
    await expect(working).toBeVisible();
    assert.equal(await working.isDisabled(), true, "the create button must be disabled while the write is in flight");
    await page.screenshot({ path: `${OUT}/integrations-race-pending-${width}.png`, fullPage: true });

    // 3. Switch owner mid-flight.
    if (width === 390) await page.getByRole("button", { name: "Back to Connections" }).click();
    await owners.getByRole("button", { name: /\bAlice\b/ }).click();
    await expect(page.getByText(/Showing Alice\./, { exact: false })).toBeVisible();
    const getsBeforeRelease = gets.length;
    state.holdCreate = false;
    await expect.poll(() => typeof state.release).toBe("function");
    state.release();
    await expect(page.getByText(/It belongs to bob;/)).toBeVisible();
    await expect(page.getByText(/Showing Alice\./, { exact: false })).toBeVisible();
    assert.ok(!gets.slice(getsBeforeRelease).includes("bob"),
      `a late create must not re-fetch the submitting owner, got ${gets.slice(getsBeforeRelease).join(", ")}`);
    // The submission itself must have carried the owner selected when it started.
    const createBody = state.bodies.find((body) => body?.action === "connection.create");
    assert.equal(createBody?.user, "bob", `the create must target the submitting owner, got ${JSON.stringify(createBody)}`);
    // And the result must say where it landed rather than implying the visible owner.
    await expect(page.getByText(/It belongs to bob;/)).toBeVisible();

    // 4. Error state re-enables the form and names the failure.
    await owners.getByRole("button", { name: /\bBob\b/ }).click();
    await expect(page.getByText(/Showing Bob\./, { exact: false })).toBeVisible();
    await page.locator("li.int-card", { hasText: "Stripe" }).getByRole("button", { name: /Stripe/ }).click();
    const detail2 = page.getByRole("region", { name: /Stripe/ });
    await detail2.waitFor();
    state.createStatus = 500;
    await detail2.getByLabel(/connection id/i).fill("bob-broken");
    await detail2.getByRole("button", { name: "Create and configure" }).click();
    await expect(detail2.getByRole("alert")).toBeVisible();
    assert.equal(await detail2.getByRole("button", { name: "Create and configure" }).isDisabled(), false,
      "the form must be usable again after a failed create");
    await page.screenshot({ path: `${OUT}/integrations-race-error-${width}.png`, fullPage: true });

    assert.deepEqual(errors, [], `page errors: ${errors.join("; ")}`);
    await context.close();
    console.log(`PASS width=${width} disabled/pending/error states and no late cross-owner fetch (gets: ${gets.join(",")})`);
  }
} finally {
  await browser?.close();
  preview.kill("SIGTERM");
}
console.log("screenshots:", OUT);
