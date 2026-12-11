/**
 * Real-entry-point repro for the Integrations owner filter.
 *
 * Boots `vite preview` on the built Svelte bundle, stubs the MSO API the way the
 * real server behaves (one owner per snapshot; `?user=` selects it), then drives
 * /integrations with a real Chromium at 390 and 1440.
 *
 * Assertions:
 *   1. the owner chip row lists every owner,
 *   2. choosing a non-default owner shows that owner's provider as connected,
 *   3. no provider card claims "not connected" while the chip says it has one.
 *
 * Run from frontend/svelte: node tests/<this>.mjs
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

// Lets a test hold one owner's response open to exercise the late-response guard.
const stateHold = { bob: false };
let releaseHeld = () => {};
let held = null;

const reservation = createServer();
reservation.listen(0, "127.0.0.1");
await once(reservation, "listening");
const port = reservation.address().port;
await new Promise((resolve) => reservation.close(resolve));
const base = "http://127.0.0.1:" + port;
const frontendDir = fileURLToPath(new URL("../", import.meta.url));

let output = "";
const preview = spawn(
  process.execPath,
  [frontendDir + "node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: frontendDir, stdio: ["ignore", "pipe", "pipe"] },
);
preview.stdout.on("data", (c) => { output += c; });
preview.stderr.on("data", (c) => { output += c; });

const conn = (user, provider, label) => ({
  user, id: user + "-main", label, provider, source: "direct", authMethod: "direct",
  scope: "account", isDefault: true, missing: [], state: "verified",
  verifiedAt: 1763700000000, lastCheckResult: null, lastCheckDetail: null,
});

const OWNERS = [
  { id: "alice", label: "Alice", isDefault: true, connectionCount: 1 },
  { id: "bob", label: "Bob", isDefault: false, connectionCount: 1 },
];
const ROWS = { alice: conn("alice", "github", "Alice GitHub"), bob: conn("bob", "stripe", "Bob Stripe") };

const catalog = {
  catalog: [
    { id: "github", title: "GitHub", description: "Repositories", sources: [{ id: "direct", label: "MSO direct", methods: [{ id: "direct", label: "Token", scope: "account", fields: [] }] }] },
    { id: "stripe", title: "Stripe", description: "Payments", sources: [{ id: "direct", label: "MSO direct", methods: [{ id: "direct", label: "Key", scope: "account", fields: [] }] }] },
    { id: "convex", title: "Convex", description: "Deployments", sources: [{ id: "direct", label: "MSO direct", methods: [{ id: "team", label: "Team token", scope: "account", fields: [] }] }] },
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
      if (url.pathname !== "/api/v1/integrations") return send({});
      if (url.searchParams.get("view") === "catalog") return send(catalog);
      const user = url.searchParams.get("user") ?? "alice";
      requests.push(`${width}:${url.pathname}${url.search}`);
      const body = {
        version: 2, user, resolution: url.searchParams.get("user") ? "explicit" : "default",
        users: OWNERS, bindings: {}, variables: {},
        connections: ROWS[user] ? [ROWS[user]] : [],
      };
      if (user === "bob" && stateHold.bob) {
        // Hold Bob's response until the test releases it, then answer late.
        await new Promise((resolve) => { held = () => { held = null; resolve(); }; });
      }
      return send(body);
    });

    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(20_000);
    await page.goto(base + "/integrations");
    await page.getByRole("heading", { name: "Connections", level: 2 }).waitFor();
    await page.getByRole("group", { name: "Provider categories" }).waitFor();
    assert.equal(await page.getByRole("tablist").count(), 0, "category filters are buttons, not a tab widget");
    const allProviders = page.getByRole("button", { name: "All providers" });
    await expect(allProviders).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Code and accounts" }).click();
    await expect(page.getByRole("button", { name: "Code and accounts" })).toHaveAttribute("aria-pressed", "true");
    await allProviders.click();

    const grid = page.getByRole("list", { name: "Connections" });
    await grid.waitFor();

    // 1. Every owner is offered; no cross-owner "All users" claim is made.
    for (const owner of ["Alice", "Bob"]) {
      await page.getByRole("button", { name: new RegExp("^" + owner) }).waitFor();
    }
    assert.equal(await page.getByRole("button", { name: /^All users/ }).count(), 0, "the console must not claim an all-owner total");
    await expect(page.getByText(/Showing Alice\./, { exact: false })).toBeVisible();

    await page.screenshot({ path: `${OUT}/integrations-${width}-all.png`, fullPage: true });

    // 2. Bob is loaded on demand and Bob's provider must read as connected.
    await page.getByRole("button", { name: /^Bob/ }).click();
    await grid.waitFor();
    const bobCard = page.locator("li.int-card", { hasText: "Stripe" });
    await bobCard.waitFor();
    const bobText = await bobCard.innerText();
    assert.match(bobText, /1 connected/, `Bob filter should show Stripe connected, got: ${bobText}`);
    await expect(page.getByText(/Showing Bob\./, { exact: false })).toBeVisible();

    // 3. No provider may read "not connected" while the owner chip claims a row.
    const cards = await page.locator("li.int-card").allInnerTexts();
    const connected = cards.filter((t) => /1 connected/.test(t));
    assert.equal(connected.length, 1, `expected exactly one connected provider for Bob, got: ${JSON.stringify(cards)}`);
    assert.ok(cards.some((t) => t.includes("GitHub") && t.includes("not connected")), "Alice's GitHub must read not connected under Bob");

    await page.screenshot({ path: `${OUT}/integrations-${width}-bob.png`, fullPage: true });

    // 4. Fast switch: Bob then Alice before Bob's response lands. A late Bob
    //    response must never paint over Alice.
    stateHold.bob = true;
    await page.getByRole("button", { name: /^Bob/ }).click();
    await page.getByRole("button", { name: /^Alice/ }).click();
    stateHold.bob = false;
    const release = () => { const fn = held; if (fn) fn(); };
    release();
    await page.locator("li.int-card", { hasText: "GitHub" }).getByText(/1 connected/).waitFor();    await expect(page.getByText(/Showing Alice\./, { exact: false })).toBeVisible();
    assert.match(await page.locator("li.int-card", { hasText: "Stripe" }).innerText(), /not connected/, "a late Bob response must not repaint Alice's grid");

    // 5. Search still narrows inside the selected owner.
    await page.getByLabel("Search connections").fill("github");
    await page.getByRole("button", { name: "Search" }).click();
    await page.waitForTimeout(150);
    assert.equal(await page.locator("li.int-card").count(), 1, "search should narrow to the one matching provider");

    assert.deepEqual(errors, [], `page errors: ${errors.join("; ")}`);
    await context.close();
    console.log(`PASS width=${width} on-demand owner load, truthful scope, late-response guard, search`);
  }
  console.log("requests:", requests.join("  "));
} finally {
  await browser?.close();
  preview.kill("SIGTERM");
}
console.log("screenshots:", OUT);
