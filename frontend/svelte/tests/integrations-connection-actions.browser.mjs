/**
 * Connection actions in the Svelte provider detail, replacing the ones in the
 * compressed manager script (lib/infra/connection-ui.ts).
 *
 * Real /integrations entry point with a stubbed API (no provider, no credential).
 *
 * Asserts, at a phone and a desktop width:
 *   1. a default connection offers no "Make default"; another connection does;
 *   2. rename, copy to another owner and share send exactly the manage request the
 *      server accepts, and re-query the owner being viewed;
 *   3. delete and unshare need a second press, and Cancel sends nothing;
 *   4. a shared alias offers only Unshare and no credential rotation.
 *
 * Run from frontend/svelte after `bun run build`: node tests/integrations-connection-actions.browser.mjs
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

const row = (id, label, extra = {}) => ({
  user: "alice", id, label, provider: "github", source: "direct", authMethod: "direct", scope: "account",
  isDefault: false, missing: [], state: "verified", verifiedAt: 1763700000000, lastCheck: null, ...extra,
});
const ROWS = [
  row("main", "Alice GitHub", { isDefault: true, fields: [{ key: "apiKey", label: "Token", secret: true, stored: true }] }),
  row("backup", "Alice backup", { fields: [{ key: "accountId", label: "Account", secret: false, stored: true }] }),
  row("team", "Team alias", { sharedFrom: { user: "bob", provider: "github", connection: "team" } }),
];
const OWNERS = [
  { id: "alice", label: "Alice", isDefault: true, connectionCount: 3 },
  { id: "bob", label: "Bob", isDefault: false, connectionCount: 1 },
];
const catalog = { catalog: [
  { id: "github", title: "GitHub", description: "Repositories", sources: [
    { id: "direct", label: "MSO direct", methods: [{ id: "direct", label: "Token", scope: "account", fields: [] }] },
  ] },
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
    const writes = [];
    const gets = [];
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
        if (body.action === "connection.delete") return send({ error: "connection_has_shared_dependents" }, 409);
        return send({ ok: true, action: body.action });
      }
      gets.push(url.searchParams.get("user") ?? "(default)");
      return send({ version: 2, user: "alice", resolution: "default", users: OWNERS, bindings: [], variables: {}, connections: ROWS });
    });

    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(20_000);
    await page.goto(base + "/integrations");
    await page.getByRole("heading", { name: "Connections", level: 2 }).waitFor();
    await page.locator("li.int-card", { hasText: "GitHub" }).getByRole("button", { name: /GitHub/ }).click();
    const detail = page.getByRole("region", { name: /GitHub/ });
    const actions = (label) => detail.getByRole("group", { name: `Actions for ${label}` });

    // 1. Default connection: no "Make default". The other one has it.
    await expect(actions("Alice GitHub").getByRole("button", { name: "Make default" })).toHaveCount(0);
    await actions("Alice backup").getByRole("button", { name: "Make default" }).click();
    await expect(page.getByText("Alice backup is now the default.")).toBeVisible();

    // 2. Rename.
    await actions("Alice backup").getByRole("button", { name: "Rename" }).click();
    await detail.getByLabel("New label").fill("Backup token");
    await detail.getByRole("button", { name: "Save label" }).click();
    await expect(page.getByText("Connection renamed to Backup token.")).toBeVisible();

    // Copy to Bob, without credentials.
    await actions("Alice GitHub").getByRole("button", { name: "Copy to owner" }).click();
    await detail.getByLabel("New connection id").fill("main-copy");
    await expect(detail.getByLabel("Copy saved credentials")).not.toBeChecked();
    await detail.getByRole("button", { name: "Copy connection" }).click();
    await expect(page.getByText("Connection copied to bob.")).toBeVisible();

    // Share with Bob as the default.
    await actions("Alice GitHub").getByRole("button", { name: "Share" }).click();
    await detail.getByLabel("Alias label").fill("Shared GitHub");
    await detail.getByLabel(/Make it the default/).check();
    await detail.locator("form.conn-actions-form").getByRole("button", { name: "Share", exact: true }).click();
    await expect(page.getByText("Connection shared with bob.")).toBeVisible();

    await actions("Alice backup").getByRole("button", { name: "Clear credentials" }).click();
    await detail.getByRole("button", { name: "Confirm clear" }).click();
    await expect(page.getByText("Credentials cleared from Alice backup.")).toBeVisible();

    // 3. Delete needs a second press; Cancel sends nothing; a refusal is explained.
    const before = writes.length;
    await actions("Alice backup").getByRole("button", { name: "Delete" }).click();
    await detail.getByRole("button", { name: "Cancel" }).click();
    assert.equal(writes.length, before, "Cancel must not send a request");
    await actions("Alice backup").getByRole("button", { name: "Delete" }).click();
    await detail.getByRole("button", { name: "Confirm delete" }).click();
    await expect(detail.getByText(/Unshare those first/)).toBeVisible();

    // 4. A shared alias offers Unshare only, and no rotation.
    const alias = actions("Team alias");
    await expect(alias.getByRole("button")).toHaveText(["Make default", "Unshare"]);
    await expect(detail.getByText("Shared by bob. Its credential is changed there.")).toBeVisible();
    await alias.getByRole("button", { name: "Unshare" }).click();
    await detail.getByRole("button", { name: "Confirm unshare" }).click();
    await expect(page.getByText("Shared alias Team alias removed.")).toBeVisible();

    const ref = { mode: "manage", confirm: true, user: "alice", provider: "github" };
    assert.deepEqual(writes, [
      { ...ref, action: "connection.default", connection: "backup" },
      { ...ref, action: "connection.rename", connection: "backup", label: "Backup token" },
      { ...ref, action: "connection.duplicate", connection: "main", target: "bob", targetConnection: "main-copy",
        label: "Alice GitHub", copyCredentials: false, makeDefault: false },
      { ...ref, action: "connection.share", connection: "main", target: "bob", label: "Shared GitHub", makeDefault: true },
      { ...ref, action: "credential.delete", connection: "backup" },
      { ...ref, action: "connection.delete", connection: "backup" },
      { ...ref, action: "connection.unshare", connection: "team" },
    ]);
    assert.ok(gets.length >= 6, `each successful change re-queries (${gets.join(", ")})`);
    assert.ok(gets.slice(1).every((user) => user === "alice"), `re-queries stay on Alice (${gets.join(", ")})`);
    await page.screenshot({ path: `${OUT}/integrations-connection-actions-${width}.png`, fullPage: true });
    assert.deepEqual(errors, [], `page errors: ${errors.join("; ")}`);
    await context.close();
    console.log(`PASS width=${width} connection actions`);
  }
} finally {
  await browser?.close();
  preview.kill("SIGTERM");
}
