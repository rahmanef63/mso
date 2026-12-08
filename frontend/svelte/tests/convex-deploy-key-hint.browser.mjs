/**
 * Convex snapshot empty-state journey for an owner who saved only a deploy key.
 *
 * Real /integrations entry point, stub API (no provider, no Convex call, no
 * credential). Asserts the panel explains the exact prerequisite proactively and
 * gives a next action, instead of an unexplained empty picker.
 *
 * Run from frontend/svelte: node tests/convex-deploy-key-hint.browser.mjs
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

// One owner, one Convex connection saved with a deployment key (authMethod deployment).
const deployKeyRow = {
  user: "alice", id: "prod-key", label: "Prod deployment key", provider: "convex", source: "direct",
  authMethod: "deployment", scope: "deployment", isDefault: true, missing: [], state: "verified",
  verifiedAt: 1763700000000, lastCheckResult: null, lastCheckDetail: null,
};
const owners = [{ id: "alice", label: "Alice", isDefault: true, connectionCount: 1 }];
const catalog = { catalog: [{ id: "convex", title: "Convex", description: "Deployments",
  sources: [{ id: "direct", label: "MSO direct", methods: [{ id: "deployment", label: "Deployment key", scope: "deployment", fields: [] }] }] }] };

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
    const context = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion: "reduce" });
    await context.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      const send = (v, s = 200) => route.fulfill({ status: s, contentType: "application/json", body: JSON.stringify(v) });
      if (url.pathname === "/api/auth/me") return send({ authenticated: true, deviceId: "fixture-device-1234", deviceLabel: "Owner console", role: "owner" });
      if (url.pathname === "/api/v1/sys/stats") return send({ cpu: { pct: 12, cores: 4 }, mem: { used: 1e9, total: 4e9 }, disk: { used: 1e9, total: 8e9 }, uptime: 100 });
      if (url.pathname !== "/api/v1/integrations") return send({});
      if (url.searchParams.get("view") === "catalog") return send(catalog);
      const user = url.searchParams.get("user") ?? "alice";
      return send({ version: 2, user, resolution: "explicit", users: owners, bindings: {}, variables: {},
        connections: user === "alice" ? [deployKeyRow] : [] });
    });

    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(20_000);
    await page.goto(base + "/integrations");
    await page.getByRole("heading", { name: "Integrations", level: 2 }).waitFor();
    await page.getByRole("button", { name: "Convex snapshots", exact: true }).click();

    const panel = page.getByRole("region", { name: "Convex snapshots", exact: true });
    await panel.waitFor();

    // The prerequisite is named, not left as an empty picker.
    await expect(panel.getByText(/Convex snapshots need a management credential/)).toBeVisible();
    await expect(panel.getByText(/Prod deployment key/)).toBeVisible();
    await expect(panel.getByText(/team access token/i)).toBeVisible();
    await expect(panel.getByText(/Team Settings → Access Tokens/)).toBeVisible();
    // Next action points at Integrations rather than offering a dead control.
    await expect(panel.getByText(/in Integrations, add a Convex Cloud/)).toBeVisible();

    // No dead controls: with nothing able to drive a snapshot, the columns are absent.
    assert.equal(await panel.getByLabel("Source deployment").count(), 0, "no export form without a management credential");

    await page.screenshot({ path: `${OUT}/convex-deploykey-${width}.png`, fullPage: true });
    assert.deepEqual(errors, [], `page errors: ${errors.join("; ")}`);
    await context.close();
    console.log(`PASS width=${width} deploy-key-only snapshot empty state names the prerequisite`);
  }
} finally {
  await browser?.close();
  preview.kill("SIGTERM");
}
console.log("screenshots:", OUT);
