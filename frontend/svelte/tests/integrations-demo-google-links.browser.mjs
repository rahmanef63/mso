/**
 * Demo logins, native Google consent and deep links in the Svelte integrations view,
 * replacing the compressed lib/infra/connection-ui.ts demo screen,
 * lib/infra/google-connection-ui.ts and the query handling in lib/infra/setup-browser.ts.
 *
 * Real /integrations entry point with a stubbed API that keeps state.
 *
 * Asserts, at a phone and a desktop width:
 *   1. `?provider=&user=&connection=` opens that owner and provider and marks the connection,
 *      without loading another owner's rows first;
 *   2. `?google=retry` shows the return notice on the open window;
 *   3. Google: bind an app, get a consent link (Google's own address, new tab), verify,
 *      disconnect after a second press, with the exact requests;
 *   4. `?cwd=` opens demo logins for that folder: create, show the password through the
 *      audited reveal only, delete after a second press.
 *
 * Run from frontend/svelte after `bun run build`: node tests/integrations-demo-google-links.browser.mjs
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

const direct = (scope) => [{ id: "direct", label: "MSO direct", methods: [{ id: "direct", label: "Token", scope, fields: [] }] }];
const CALLBACK = "https://mso.test/api/integrations/google/callback";
const CONSENT = "https://accounts.google.com/o/oauth2/v2/auth?client_id=fixture&state=fixture";
const catalog = { catalog: [
  { id: "cloudflare", title: "Cloudflare", description: "DNS", sources: direct("account") },
  { id: "google-oauth-app", title: "Google OAuth app", description: "OAuth client", sources: direct("app"),
    nativeGoogle: true, configurationOnly: true, callbackUrl: CALLBACK, operations: [] },
  { id: "google-search-console", title: "Search Console", description: "Search data", sources: direct("user"),
    nativeGoogle: true, callbackUrl: CALLBACK, operations: [{ provider: "google-search-console", name: "searchconsole.sites.list", description: "List verified sites" }] },
] };

function freshState() {
  return {
    users: { alice: { label: "Alice" }, bob: { label: "Bob" } },
    google: { appConnection: null, account: null },
    demo: { "/srv/site": [] },
  };
}

function row(user, provider, id, label, extra = {}) {
  return { user, id, label, provider, source: "direct", authMethod: "direct", scope: "account", isDefault: true,
    missing: [], state: "verified", verifiedAt: null, lastCheck: null, ...extra };
}

function snapshot(state, requested) {
  const user = requested && state.users[requested] ? requested : "alice";
  const users = Object.entries(state.users).map(([id, u]) => ({ id, label: u.label, isDefault: id === "alice", connectionCount: 1 }));
  const connections = user === "bob" ? [row("bob", "cloudflare", "staging", "Staging DNS")] : [
    row("alice", "cloudflare", "production", "Production DNS"),
    row("alice", "google-oauth-app", "my-app", "My Google app", { state: "app-configured" }),
    row("alice", "google-search-console", "site", "Search site", {
      state: state.google.appConnection ? "authorization-required" : "app-required",
      google: { appConnection: state.google.appConnection, requiredScope: "https://www.googleapis.com/auth/webmasters.readonly",
        account: state.google.account } }),
  ];
  return { version: 2, user, resolution: requested ? "explicit" : "default", users, connections,
    bindings: [{ path: "/srv/private", user: "bob", connections: {} }, { path: "/srv/site", user: "alice", connections: {} },
      { path: "/srv/staging", user: "alice", connections: {} }], variables: {} };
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
    const reads = [];
    const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 1000 }, reducedMotion: "reduce" });
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
    await context.route("**/api/**", async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const send = (v, s = 200) => route.fulfill({ status: s, contentType: "application/json", body: JSON.stringify(v) });
      if (url.pathname === "/api/auth/me") return send({ authenticated: true, deviceId: "fixture-device-1234", deviceLabel: "Owner console", role: "owner" });
      if (url.pathname === "/api/v1/sys/stats") return send({ cpu: { pct: 1, cores: 4 }, mem: { used: 1e9, total: 4e9 }, disk: { used: 1e9, total: 8e9 }, uptime: 1 });
      if (url.pathname === "/api/integrations/google/start") {
        writes.push({ route: "google.start", ...req.postDataJSON() });
        return send({ authorizationUrl: CONSENT, expiresIn: 600 });
      }
      if (url.pathname !== "/api/v1/integrations") return send({});
      if (url.searchParams.get("view") === "catalog") return send(catalog);
      if (req.method() === "POST") {
        const body = req.postDataJSON();
        writes.push(body);
        if (body.mode === "reveal") return send({ key: "password", value: "s3cret-demo" });
        if (body.operation === "google.bind") state.google.appConnection = body.arguments.appConnection;
        if (body.operation === "google.disconnect") state.google.account = null;
        if (body.operation === "verify") return send({ id: body.provider, ok: false, detail: "google_reauthorization_required" });
        if (body.action === "demo.list") return send({ owner: "alice", workspace: body.cwd, demoUsers: state.demo[body.cwd] ?? [] });
        if (body.action === "demo.create") {
          state.demo[body.cwd].push({ id: "d1", email: body.email, label: body.label, site: body.site, password: body.password, hasPassword: true });
          return send({ id: "d1" });
        }
        if (body.action === "demo.delete") { state.demo[body.cwd] = state.demo[body.cwd].filter((r) => r.id !== body.id); return send({ id: body.id, deleted: true }); }
        return send({ ok: true });
      }
      reads.push(url.searchParams.get("user"));
      return send(snapshot(state, url.searchParams.get("user")));
    });

    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(20_000);

    // 1. A connection address opens that owner and provider, and marks that connection.
    await page.goto(base + "/integrations?provider=cloudflare&user=bob&connection=staging");
    await expect(page.locator('[data-connection-id="staging"][data-addressed="true"]')).toBeVisible();
    await expect(page.getByText("bob · direct · direct")).toBeVisible();
    assert.ok(reads.includes("bob"), "the console loaded the owner named in the address");
    assert.ok(!reads.includes("alice"), "the console never loaded another owner's rows first");

    // 2. Returning from Google shows what happened, on the window that is already open.
    await page.goto(base + "/integrations?google=retry");
    await expect(page.getByText(/Google authorization was not completed/)).toBeVisible();

    // 3. Google: choose the app, get a consent link, verify, disconnect.
    await page.goto(base + "/integrations?provider=google-search-console&user=alice&connection=site");
    const google = page.getByRole("region", { name: "Google access for Search site" });
    await expect(google.getByText(CALLBACK)).toBeVisible();
    await expect(google.getByRole("button", { name: "Connect with Google" })).toBeDisabled();
    await google.getByLabel("Google OAuth app").selectOption("my-app");
    await google.getByRole("button", { name: "Use selected app" }).click();
    await expect(page.getByText("Search site now uses the Google app my-app.").first()).toBeVisible();
    await google.getByRole("button", { name: "Connect with Google" }).click();
    const link = google.getByRole("link", { name: "Continue to Google" });
    await expect(link).toHaveAttribute("href", CONSENT);
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    await google.getByRole("button", { name: "Verify API access" }).click();
    await expect(page.getByText(/Status: Google authorization expired or changed/).first()).toBeVisible();
    await google.getByRole("button", { name: "Disconnect from MSO" }).click();
    await google.getByRole("button", { name: "Confirm disconnect" }).click();
    await expect(page.getByText(/Google authorization removed from MSO/).first()).toBeVisible();

    // 4. Demo logins for a folder named in the address.
    const demo = page.getByRole("region", { name: "Demo logins" });
    await page.goto(base + "/integrations?user=alice&cwd=%2Fsrv%2Fprivate");
    await expect(demo.getByText(/does not match a folder/)).toBeVisible();
    await expect(demo.getByLabel("Project folder")).toHaveValue("");
    await expect(demo.locator('option[value="/srv/private"]')).toHaveCount(0);
    await expect(demo.getByLabel("Demo email")).toHaveCount(0);
    assert.ok(!writes.some((w) => w.action === "demo.list"));
    await page.goto(base + "/integrations?cwd=%2Fsrv%2Fsite");
    const folders = demo.getByLabel("Project folder");
    await expect(folders).toHaveValue("/srv/site");
    await demo.getByLabel("Password", { exact: true }).fill("discard-me");
    await expect(folders).toBeDisabled();
    await demo.getByRole("button", { name: "Discard draft" }).click();
    await folders.selectOption("/srv/staging");
    await expect(demo.getByLabel("Password", { exact: true })).toHaveValue("");
    await folders.selectOption("/srv/site");
    await expect(demo.getByText("No demo logins for this folder yet.")).toBeVisible();
    await demo.getByLabel("Demo email").fill("qa@example.com");
    await demo.getByLabel("Password", { exact: true }).fill("s3cret-demo");
    await demo.getByLabel("Label (optional)").fill("QA account");
    await demo.getByRole("button", { name: "Save demo login" }).click();
    await expect(demo.getByText("QA account")).toBeVisible();
    await expect(demo.getByText("s3cret-demo")).toHaveCount(0);
    await demo.getByRole("button", { name: "Show Password for qa@example.com" }).click();
    await expect(demo.getByText("s3cret-demo")).toBeVisible();
    await demo.getByRole("button", { name: "Delete demo login qa@example.com" }).click();
    await demo.getByRole("button", { name: "Confirm delete" }).click();
    await expect(demo.getByText("No demo logins for this folder yet.")).toBeVisible();

    const ops = writes.map((w) => w.route ?? w.operation ?? w.action ?? w.mode);
    assert.deepEqual(ops.filter((o) => o !== "demo.list"), [
      "google.bind", "google.start", "verify", "google.disconnect", "demo.create", "reveal", "demo.delete",
    ]);
    assert.deepEqual(writes.find((w) => w.operation === "google.bind"), { mode: "execute", user: "alice",
      provider: "google-search-console", connection: "site", operation: "google.bind", arguments: { appConnection: "my-app" }, confirm: true });
    assert.deepEqual(writes.find((w) => w.route === "google.start"), { route: "google.start", user: "alice", provider: "google-search-console", connection: "site" });
    assert.deepEqual(writes.find((w) => w.action === "demo.create"), { mode: "manage", action: "demo.create", confirm: true, expectedOwner: "alice",
      cwd: "/srv/site", email: "qa@example.com", password: "s3cret-demo", label: "QA account" });
    assert.deepEqual(writes.find((w) => w.mode === "reveal"), { mode: "reveal", cwd: "/srv/site", demoId: "d1", key: "password" });

    await page.screenshot({ path: `${OUT}/integrations-demo-google-links-${width}.png`, fullPage: true });
    assert.deepEqual(errors, [], `page errors: ${errors.join("; ")}`);
    await context.close();
    console.log(`PASS width=${width} demo logins, Google and links`);
  }
} finally {
  await browser?.close();
  preview.kill("SIGTERM");
}
