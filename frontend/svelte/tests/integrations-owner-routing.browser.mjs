/**
 * The "Owner and routing" section of the Svelte integrations view, replacing the
 * owner, folder and variable screens of the compressed manager in lib/infra/connection-ui.ts.
 *
 * Real /integrations entry point with a stubbed API that keeps state, so each change
 * is visible after the console re-queries.
 *
 * Asserts, at a phone and a desktop width:
 *   1. folder routes and variables from the snapshot are listed;
 *   2. a route and a variable can be added and removed, with the exact manage requests;
 *   3. renaming the owner moves the console to the new id; deleting needs a second press
 *      and moves the console to the default owner.
 *
 * Run from frontend/svelte after `bun run build`: node tests/integrations-owner-routing.browser.mjs
 */
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { mkdirSync } from "node:fs";
import { expect } from "@playwright/test";
import { launchChromium } from "./_browser-launch.mjs";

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

const catalog = { catalog: [
  { id: "cloudflare", title: "Cloudflare", description: "DNS", sources: [
    { id: "direct", label: "MSO direct", methods: [{ id: "direct", label: "Token", scope: "account", fields: [] }] },
  ] },
] };

function freshState() {
  return {
    defaultUser: "alice",
    users: { alice: { label: "Alice" }, bob: { label: "Bob" } },
    bindings: [{ path: "/srv/old", user: "alice", connections: {} }],
    variables: { OLD_TOKEN: { provider: "cloudflare", user: "alice", connection: "production" } },
  };
}

function snapshot(state, requested) {
  const user = requested && state.users[requested] ? requested : state.defaultUser;
  const users = Object.entries(state.users).map(([id, u]) => ({
    id, label: u.label, isDefault: id === state.defaultUser, connectionCount: id === user ? 1 : 0,
  }));
  const connections = [{
    user, id: "production", label: "Production DNS", provider: "cloudflare", source: "direct", authMethod: "direct",
    scope: "account", isDefault: true, missing: [], state: "verified", verifiedAt: 1763700000000, lastCheck: null,
  }];
  return { version: 2, user, resolution: requested ? "explicit" : "default", users, bindings: state.bindings,
    variables: state.variables, connections };
}

function apply(state, body) {
  if (body.action === "folder.map") {
    state.bindings = state.bindings.filter((b) => b.path !== body.path);
    state.bindings.push({ path: body.path, user: body.user, connections: body.provider ? { [body.provider]: body.connection } : {} });
  }
  if (body.action === "folder.unmap") state.bindings = state.bindings.filter((b) => b.path !== body.path);
  if (body.action === "variable.set") state.variables[body.key] = { provider: body.provider, user: body.user, connection: body.connection };
  if (body.action === "variable.delete") delete state.variables[body.key];
  if (body.action === "user.rename") {
    state.users[body.target] = { label: body.label };
    delete state.users[body.user];
    if (state.defaultUser === body.user) state.defaultUser = body.target;
  }
  if (body.action === "user.delete") delete state.users[body.user];
}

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
    const state = freshState();
    const writes = [];
    let releaseDefault;
    const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 1000 }, reducedMotion: "reduce" });
    await context.route("**/api/**", async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const send = (v, s = 200) => route.fulfill({ status: s, contentType: "application/json", body: JSON.stringify(v) });
      if (url.pathname === "/api/auth/me") return send({ authenticated: true, deviceId: "fixture-device-1234", deviceLabel: "Owner console", role: "owner" });
      if (url.pathname === "/api/v1/sys/stats") return send({ cpu: { pct: 1, cores: 4 }, mem: { used: 1e9, total: 4e9 }, disk: { used: 1e9, total: 8e9 }, uptime: 1 });
      if (url.pathname !== "/api/v1/integrations") return send({});
      if (url.searchParams.get("view") === "catalog") return send(catalog);
      if (req.method() === "POST") {
        const body = req.postDataJSON();
        writes.push(body);
        if (body.action === "user.default") {
          await new Promise((resolve) => { releaseDefault = resolve; });
          state.defaultUser = body.user;
        }
        apply(state, body);
        return send({ ok: true, action: body.action });
      }
      return send(snapshot(state, url.searchParams.get("user")));
    });

    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(20_000);
    await page.goto(base + "/integrations");
    await page.getByRole("heading", { name: "Connections", level: 2 }).waitFor();
    if (width === 390) await page.getByLabel("Integration tools").selectOption("owner");
    else await page.getByRole("button", { name: "Owner and routing" }).click();

    // 1. Existing route and variable are listed.
    const routing = page.getByRole("region", { name: "Folder routing" });
    const variables = page.getByRole("region", { name: "Integration variables" });
    await expect(routing.getByText("/srv/old")).toBeVisible();
    await expect(variables.getByText("OLD_TOKEN")).toBeVisible();

    // 2. Add a pinned route, remove the old one.
    await routing.getByLabel("Folder path").fill("/srv/site");
    await routing.getByLabel("Pin a connection (optional)").selectOption("cloudflare/production");
    await routing.getByRole("button", { name: "Route to alice" }).click();
    await expect(page.getByText("/srv/site now uses owner alice.")).toBeVisible();
    await expect(routing.getByText("alice · cloudflare=production")).toBeVisible();
    await routing.getByLabel("Folder path").fill("/srv/site");
    await expect(routing.getByText(/This route has pinned connections/)).toBeVisible();
    await expect(routing.getByRole("button", { name: "Route to alice" })).toBeDisabled();
    await routing.getByRole("button", { name: "Remove route for /srv/old" }).click();
    await routing.getByRole("button", { name: "Confirm remove" }).click();
    await expect(routing.getByText("/srv/old")).toHaveCount(0);

    // Add a variable, remove the old one.
    await variables.getByLabel("Variable name").fill("DNS_TOKEN");
    await variables.getByLabel("Connection").selectOption("cloudflare/production");
    await variables.getByRole("button", { name: "Save variable" }).click();
    await expect(variables.getByText("DNS_TOKEN")).toBeVisible();
    await variables.getByRole("button", { name: "Remove variable OLD_TOKEN" }).click();
    await variables.getByRole("button", { name: "Confirm remove" }).click();
    await expect(variables.getByText("OLD_TOKEN")).toHaveCount(0);

    // 3. Rename the owner; the console follows the new id.
    const settings = page.getByRole("region", { name: "Credential owner" });
    await settings.getByRole("button", { name: "Rename" }).click();
    await settings.getByLabel("New owner id").fill("alice-work");
    await settings.getByLabel("Display label").fill("Alice work");
    await settings.getByRole("button", { name: "Rename owner" }).click();
    await expect(page.getByText("Owner alice renamed to alice-work.")).toBeVisible();
    await expect(settings.getByText("alice-work", { exact: true })).toBeVisible();

    // Delete needs a second press and moves to the default owner (bob is the only one left).
    state.defaultUser = "bob";
    await settings.getByRole("button", { name: "Delete owner" }).click();
    await settings.getByRole("button", { name: "Confirm delete" }).click();
    await expect(page.getByText("Owner alice-work deleted.")).toBeVisible();
    await expect(settings.getByText("bob", { exact: true })).toBeVisible();

    const pick = (action) => writes.filter((w) => w.action === action);
    assert.deepEqual(writes.map((w) => w.action), [
      "folder.map", "folder.unmap", "variable.set", "variable.delete", "user.rename", "user.delete",
    ]);
    assert.deepEqual(pick("folder.map")[0], { mode: "manage", action: "folder.map", confirm: true, user: "alice",
      path: "/srv/site", provider: "cloudflare", connection: "production" });
    assert.deepEqual(pick("variable.set")[0], { mode: "manage", action: "variable.set", confirm: true, key: "DNS_TOKEN",
      user: "alice", provider: "cloudflare", connection: "production" });
    assert.deepEqual(pick("user.rename")[0], { mode: "manage", action: "user.rename", confirm: true, user: "alice",
      target: "alice-work", label: "Alice work" });
    assert.deepEqual(pick("user.delete")[0], { mode: "manage", action: "user.delete", confirm: true, user: "alice-work" });

    // A delayed default change must not move the console back after selecting another owner.
    if (width === 1440) {
      state.users.carol = { label: "Carol" };
      state.defaultUser = "carol";
      await page.goto(base + "/integrations?section=owner&user=bob");
      await settings.getByRole("button", { name: "Set as default" }).click();
      await expect.poll(() => typeof releaseDefault).toBe("function");
      const owners = page.getByRole("group", { name: "Credential owner" });
      await owners.getByRole("button", { name: /\bCarol\b/ }).click();
      await expect(settings.getByText("carol", { exact: true })).toBeVisible();
      releaseDefault();
      await expect(page.getByText("Bob is now the default owner.")).toBeVisible();
      await expect(settings.getByText("carol", { exact: true })).toBeVisible();
    }

    await page.screenshot({ path: `${OUT}/integrations-owner-routing-${width}.png`, fullPage: true });
    assert.deepEqual(errors, [], `page errors: ${errors.join("; ")}`);
    await context.close();
    console.log(`PASS width=${width} owner and routing`);
  }
} finally {
  await browser?.close();
  preview.kill("SIGTERM");
}
