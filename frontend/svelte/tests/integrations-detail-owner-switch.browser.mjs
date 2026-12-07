/**
 * Provider detail across an owner switch, then a re-query from inside the detail.
 *
 * Real /integrations entry point with a stubbed API (no provider, no credential,
 * no Convex call). Two owners, one provider each.
 *
 * Asserts:
 *   1. switching owner while a provider detail is open closes that detail, so no
 *      previous owner's connection stays on screen;
 *   2. opening a provider under the new owner shows only that owner's rows;
 *   3. a change made inside the detail re-queries the owner being viewed, not the
 *      resolved default owner.
 *
 * Run from frontend/svelte: node tests/integrations-detail-owner-switch.browser.mjs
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
const ROWS = {
  alice: conn("alice", "github", "alice-gh", "Alice GitHub"),
  bob: conn("bob", "stripe", "bob-stripe", "Bob Stripe"),
};
const catalog = {
  catalog: [
    { id: "github", title: "GitHub", description: "Repositories", sources: [{ id: "direct", label: "MSO direct", methods: [{ id: "direct", label: "Token", scope: "account", fields: [] }] }] },
    { id: "stripe", title: "Stripe", description: "Payments", sources: [{ id: "direct", label: "MSO direct", methods: [{ id: "direct", label: "Key", scope: "account", fields: [] }] }] },
  ],
};

let browser;
const requests = [];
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
        requests.push(`${width}:POST`);
        return send({ ok: true, action: "connection.create" });
      }
      const user = url.searchParams.get("user") ?? "alice";
      requests.push(`${width}:GET ${url.search || "(default)"}`);
      return send({ version: 2, user, resolution: url.searchParams.get("user") ? "explicit" : "default",
        users: OWNERS, bindings: {}, variables: {}, connections: ROWS[user] ? [ROWS[user]] : [] });
    });

    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(20_000);
    await page.goto(base + "/integrations");
    await page.getByRole("heading", { name: "Integrations", level: 2 }).waitFor();
    await expect(page.getByText(/Showing Alice\./, { exact: false })).toBeVisible();

    // 1. Open Alice's provider detail.
    await page.locator("li.int-card", { hasText: "GitHub" }).getByRole("button", { name: /GitHub/ }).click();
    const detail = page.getByRole("region", { name: /GitHub/ });
    await expect(detail.getByText(/Alice GitHub/)).toBeVisible();
    // 2. Switch owner while the detail is open: the detail must not survive with
    //    Alice's connection under Bob's snapshot.
    await page.getByRole("button", { name: /^Bob/ }).click();
    await expect(page.getByText(/Showing Bob\./, { exact: false })).toBeVisible();
    assert.equal(await page.getByRole("region", { name: /GitHub/ }).count(), 0, "an open detail must close on owner switch");
    assert.equal(await page.getByText("Alice GitHub").count(), 0, "the previous owner's connection must not remain visible");

    // 3. Open Bob's provider; only Bob's row is shown.
    await page.locator("li.int-card", { hasText: "Stripe" }).getByRole("button", { name: /Stripe/ }).click();
    const bobDetail = page.getByRole("region", { name: /Stripe/ });
    await expect(bobDetail.getByText(/Bob Stripe/)).toBeVisible();
    assert.equal(await page.getByText("Alice GitHub").count(), 0, "no cross-owner rows under Bob");

    // 3b. The create form must target the owner being viewed, not the default one.
    assert.equal(await bobDetail.getByLabel(/credential profile/i).inputValue(), "bob",
      "the create form must default to the viewed owner, not the first profile");

    // 4. Change something inside the detail; the re-query must stay on Bob.
    await bobDetail.getByLabel(/connection id/i).fill("bob-new");
    await bobDetail.getByRole("button", { name: "Create and configure" }).click();
    await expect(page.getByText(/Showing Bob\./, { exact: false })).toBeVisible({ timeout: 10_000 });
    // Give any stale default-owner refresh time to land before claiming stability.
    await page.waitForTimeout(800);
    await expect(page.getByText(/Showing Bob\./, { exact: false })).toBeVisible();

    await page.screenshot({ path: `${OUT}/integrations-detail-switch-${width}.png`, fullPage: true });
    assert.deepEqual(errors, [], `page errors: ${errors.join("; ")}`);
    // The change must have re-queried Bob, not the default owner.
    const ownerGets = requests.filter((entry) => entry.startsWith(`${width}:GET`));
    assert.equal(ownerGets.at(-1), `${width}:GET ?user=bob`, `re-query after a change must target the viewed owner, got ${ownerGets.join(" | ")}`);
    await context.close();
    console.log(`PASS width=${width} detail closes on owner switch, requery stays on the viewed owner`);
  }
} finally {
  await browser?.close();
  preview.kill("SIGTERM");
}
console.log("requests:", requests.join("  "));
console.log("screenshots:", OUT);
