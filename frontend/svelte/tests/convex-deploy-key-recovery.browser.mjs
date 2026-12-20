/**
 * Convex deploy-key form, then management-credential snapshot recovery.
 *
 * Inert local stub only: no provider call, no Convex call, no real credential.
 * The "credential" values are obviously fake placeholders and the setup/save
 * endpoints are stubbed to accept them.
 *
 * Asserts:
 *   1. the deploy-key method accepts a key alone and recovers from grant exhaustion;
 *   2. saving it leaves the Snapshots panel explaining the management prerequisite;
 *   3. once the stub reports a team-token connection, "Refresh saved snapshots"
 *      recovers to the export form and the prerequisite notice disappears.
 *
 * Run from frontend/svelte: node tests/convex-deploy-key-recovery.browser.mjs
 */
import { openSnapshots } from "./_open-snapshots.mjs";
import assert from "node:assert/strict";
import { preview } from "vite";
import { expect } from "@playwright/test";
import { freeLoopbackPort } from "./window-shell-fixtures.mjs";
import { launchChromium } from "./_browser-launch.mjs";

const port = await freeLoopbackPort();
const host = "127.0.0.1";
const base = `http://${host}:${port}`;
const server = await preview({
  configFile: false,
  build: { outDir: "build" },
  preview: { host, port, strictPort: true, open: false },
});

const now = Date.now();
const conn = (user, provider, id, label, authMethod) => ({
  user, id, label, provider, source: "direct", authMethod, scope: "account",
  isDefault: true, missing: [], state: "verified", verifiedAt: now, lastCheckResult: null, lastCheckDetail: null,
});
const catalog = { catalog: [{
  id: "convex", title: "Convex", description: "One provider, both deployment kinds",
  sources: [{ id: "direct", label: "MSO direct", methods: [
    { id: "team", label: "Convex Cloud · team access token", scope: "account", fields: [] },
    { id: "deployment", label: "Convex Cloud · deployment key", scope: "deployment", fields: [] },
    { id: "admin", label: "Self-hosted · URL + admin key", scope: "self-hosted", fields: [] },
  ] }],
}] };
const owners = [{ id: "alice", label: "Alice", isDefault: true, connectionCount: 1 }];
const setupSchema = {
  title: "Convex", method: "deployment", label: "Convex", user: "alice", connection: "prod-key",
  source: "direct", authMethod: "deployment", scope: "deployment", remainingAttempts: 5,
  fields: [
    { key: "deployKey", label: "Deployment key", secret: true, required: true, description: "Copy the full key from Convex Settings → Deploy Keys.", placeholder: "prod:fixture-deployment|eyJ2IjoiMiIs..." },
    { key: "deploymentName", label: "Deployment name", secret: false, required: false, description: "Leave blank to use the name in the key.", placeholder: "fixture-deployment" },
  ],
  guidance: { steps: ["Open the Convex dashboard.", "Copy the deployment key and name."] },
};

let browser;
try {
  browser = await launchChromium();
  for (const width of [390, 1440]) {
    // state.rows is mutated by the test to simulate the owner adding a team token.
    const state = { rows: [conn("alice", "convex", "prod-key", "Prod deployment key", "deployment")] };
    let grants = 0, saves = 0;
    const context = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion: "reduce", colorScheme: width === 390 ? "dark" : "light" });
    await context.route("**/*", (route) => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    await context.route("**/api/**", async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const send = (v, s = 200) => route.fulfill({ status: s, contentType: "application/json", body: JSON.stringify(v) });
      if (url.pathname === "/api/auth/me") return send({ authenticated: true, deviceId: "fixture-device-1234", deviceLabel: "Owner console", role: "owner" });
      if (url.pathname === "/api/v1/sys/stats") return send({ cpu: { pct: 12, cores: 4 }, mem: { used: 1e9, total: 4e9 }, disk: { used: 1e9, total: 8e9 }, uptime: 100 });
      if (url.pathname === "/api/v1/infra/setup") {
        assert.deepEqual(req.postDataJSON(), { user: "alice", provider: "convex", connection: "prod-key", method: "deployment" });
        return send({ token: (++grants === 1 ? "a" : "b").repeat(43), setup: { ...setupSchema, expiresAt: Date.now() + 60000 } });
      }
      if (url.pathname === "/api/integrations/setup") {
        assert.equal(req.headers().authorization, `Bearer ${((grants === 1) ? "a" : "b").repeat(43)}`);
        assert.deepEqual(req.postDataJSON(), { action: "save", values: { deployKey: "prod:fixture-deployment|synthetic-key" } });
        if (++saves <= 2) return send({
          error: "credential_validation_failed", message: "Check that the Deployment key belongs to this deployment.",
          field: "deployKey", remainingAttempts: 2 - saves,
        }, 422);
        return send({ ok: true, verified: true, provider: "convex" });
      }
      if (url.pathname !== "/api/v1/integrations") return send({});
      if (url.searchParams.get("view") === "catalog") return send(catalog);
      if (req.method() === "POST") {
        const body = req.postDataJSON();
        if (body?.operation === "convex.snapshot.list") return send({ identity: {}, result: { snapshots: [], imports: [] } });
        return send({ ok: true, result: {} });
      }
      const user = url.searchParams.get("user") ?? "alice";
      return send({ version: 2, user, resolution: "explicit", users: owners, bindings: {}, variables: {}, connections: state.rows });
    });

    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
    const page = await context.newPage();
    await page.clock.install();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(20_000);
    await page.goto(base + "/integrations");
    await page.getByRole("heading", { name: "Connections", level: 2 }).waitFor();

    // 1. Deploy-key form can infer the deployment name from the key.
    await page.locator("li.int-card", { hasText: "Convex" }).getByRole("button", { name: /Convex/ }).click();
    const detail = page.getByRole("region", { name: "Convex", exact: true });
    await detail.getByRole("button", { name: "Rotate credential" }).click();

    const key = page.getByLabel("Deployment key *", { exact: true });
    await expect(key).toBeVisible();
    await expect(page.getByLabel("Deployment name", { exact: true })).toBeHidden();

    const show = detail.getByRole("button", { name: "Show Deployment key", exact: true });
    const copy = detail.getByRole("button", { name: "Copy Deployment key", exact: true });
    await expect(copy).toBeDisabled();
    assert.equal(await detail.getByRole("button", { name: /^(Show|Copy) Deployment name/ }).count(), 0);
    const draft = "prod:fixture-deployment|synthetic-key";
    await key.fill(draft);
    for (const button of [show, copy]) {
      await expect(button).toBeEnabled();
      await expect(button).toHaveText("");
      await expect(button.locator("svg")).toBeVisible();
      assert.ok(await button.evaluate(el => el.offsetWidth >= 44 && el.offsetHeight >= 44));
    }
    assert.ok(await detail.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await key.press("Tab");
    await expect(show).toBeFocused();
    await show.press("Enter");
    await expect(key).toHaveAttribute("type", "text");
    await page.getByRole("button", { name: "Hide Deployment key" }).click();
    await expect(key).toHaveAttribute("type", "password");
    await copy.click();
    await expect(detail.getByRole("status").filter({ hasText: "Copied" })).toBeVisible();
    assert.ok(await page.evaluate(async sample => await navigator.clipboard.readText() === sample, draft));
    await expect(key).toHaveAttribute("type", "password");
    assert.equal(saves, 0);
    await show.click();
    await page.keyboard.press("Escape");
    await expect(key).toHaveAttribute("type", "password");
    await show.click();
    await page.clock.fastForward(30_100);
    await expect(key).toHaveAttribute("type", "password");
    await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined }));
    await copy.click();
    await expect(detail.getByRole("status").filter({ hasText: "Copy failed" })).toBeVisible();
    await expect(key).toHaveAttribute("type", "password");
    await expect(key).toHaveValue(draft);
    await key.press("Enter");
    await expect(page.getByText("1 validation attempt left")).toBeVisible();
    await expect(key).toHaveAttribute("aria-invalid", "true");
    await page.getByRole("button", { name: "Verify & save" }).click();
    await expect(copy).toBeDisabled();
    await expect(key).toHaveValue("");
    await page.getByRole("button", { name: "Reopen secure setup" }).click();
    await expect(page.getByText("5 validation attempts left")).toBeVisible();
    await expect(key).toHaveValue("");
    await key.fill("prod:fixture-deployment|synthetic-key");
    await page.getByRole("button", { name: "Verify & save" }).click();
    await expect(page.getByText("Convex verified and saved.")).toBeVisible();
    assert.equal(grants, 2);

    // 2. Snapshots still explains the management prerequisite.
    await page.getByRole("button", { name: /^(Back to )?Connections$/ }).click();
    await openSnapshots(page);
    const panel = page.getByRole("region", { name: "Convex snapshots", exact: true });
    await panel.waitFor();
    await expect(panel.getByText(/need a management credential/)).toBeVisible();

    // 3. Recovery: the owner adds a team token; refresh must pick it up.
    state.rows = [...state.rows, conn("alice", "convex", "team-token", "Team token", "team")];
    await panel.getByRole("button", { name: "Refresh saved snapshots" }).click();
    await expect(panel.getByText(/need a management credential/)).toHaveCount(0, { timeout: 10_000 });
    await expect(panel.getByLabel("Source deployment")).toBeVisible();

    assert.deepEqual(errors, [], `page errors: ${errors.join("; ")}`);
    await context.close();
    console.log(`PASS width=${width} deploy-key form fields, prerequisite, then snapshot recovery`);
  }
} finally {
  await browser?.close();
  await server.close();
}
