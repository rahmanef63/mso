/**
 * OAuth sign-in for an MCP connection on the real /integrations entry point, with a stubbed API
 * that keeps state. Checks, at a phone and a desktop width: the MCP category lists the providers,
 * the owner sees the sign-in host before opening it, the return address shows the result, and
 * verify and a two-step sign-out name the exact connection.
 *
 * Run from frontend/svelte after `bun run build`: node tests/integrations-mcp-sign-in.browser.mjs
 */
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { expect } from "@playwright/test";
import { launchChromium } from "./_browser-launch.mjs";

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

const PAGE = "https://login.example.test/authorize?client_id=x&state=abc&code_challenge=c&code_challenge_method=S256";
const method = (id, label) => ({ id, label, scope: "account", fields: [] });
const sources = (...methods) => [{ id: "direct", label: "MSO direct", methods }];
const catalog = { catalog: [
  { id: "mcp", title: "Custom MCP", description: "Any server", sources: sources(method("direct", "Access token"), method("oauth2", "Sign in with OAuth"), method("none", "Open server")) },
  { id: "elevenlabs-mcp", title: "ElevenLabs MCP", description: "Hosted server", sources: sources(method("oauth2", "Sign in with OAuth")) },
] };
const row = (signedIn) => ({ user: "alice", id: "voice", label: "Voice", provider: "elevenlabs-mcp", source: "direct", authMethod: "oauth2",
  scope: "account", isDefault: true, missing: [], state: signedIn ? "unverified" : "authorization-required", verifiedAt: null, lastCheck: null,
  mcpSignIn: { signedIn, issuer: signedIn ? "https://login.example.test" : null, permissions: signedIn ? ["voices_read"] : [] } });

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
    let signedIn = false;
    const writes = [];
    const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 1000 }, reducedMotion: "reduce" });
    await context.addInitScript(() => localStorage.setItem("mso:onboarding:v1", "done"));
    await context.route("**/api/**", async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const send = (v) => route.fulfill({ contentType: "application/json", body: JSON.stringify(v) });
      if (url.pathname === "/api/auth/me") return send({ authenticated: true, deviceId: "fixture-device-1234", deviceLabel: "Owner console", role: "owner" });
      if (url.pathname === "/api/integrations/mcp/start") {
        writes.push({ route: "mcp.start", ...req.postDataJSON() });
        return send({ authorizationUrl: PAGE, issuer: "https://login.example.test", expiresIn: 600 });
      }
      if (url.pathname !== "/api/v1/integrations") return send({});
      if (url.searchParams.get("view") === "catalog") return send(catalog);
      if (req.method() === "POST") {
        const body = req.postDataJSON();
        writes.push(body);
        if (body.operation === "mcp.disconnect") signedIn = false;
        return send(body.operation === "verify" ? { id: body.provider, ok: true, detail: "2 tools available" } : { ok: true });
      }
      return send({ version: 2, user: "alice", resolution: "default", users: [{ id: "alice", label: "Alice", isDefault: true, connectionCount: 1 }],
        connections: [row(signedIn)], bindings: [], variables: {} });
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(20_000);

    await page.goto(base + "/integrations");
    await expect(page.locator("option", { hasText: "MCP and custom API" })).toHaveCount(1);
    await expect(page.locator("li.int-card").filter({ hasText: "Custom MCP" })).toBeVisible();

    await page.goto(base + "/integrations?provider=elevenlabs-mcp&user=alice&connection=voice");
    const panel = page.getByRole("region", { name: "MCP sign-in for Voice" });
    await expect(panel.getByText(/You are not signed in/)).toBeVisible();
    await expect(panel.getByRole("button", { name: "Verify connection" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Edit settings" })).toBeVisible();
    await panel.getByRole("button", { name: "Sign in" }).click();
    const link = panel.getByRole("link", { name: "Continue to login.example.test" });
    await expect(link).toHaveAttribute("href", PAGE);
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");

    signedIn = true;
    await page.goto(base + "/integrations?provider=elevenlabs-mcp&user=alice&connection=voice&mcp=authorized");
    await expect(page.getByText(/Signed in to the MCP server/)).toBeVisible();
    await expect(panel.getByText("Signed in through login.example.test.")).toBeVisible();
    await expect(panel.getByText("Permissions: voices_read")).toBeVisible();
    await panel.getByRole("button", { name: "Verify connection" }).click();
    await expect(page.getByText("Verified: 2 tools available").first()).toBeVisible();
    const box = await panel.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= width, "the panel fits the screen");
    if (process.env.MSO_SHOT_DIR) await page.screenshot({ path: `${process.env.MSO_SHOT_DIR}/mcp-sign-in-${width}.png` });
    await panel.getByRole("button", { name: "Sign out" }).click();
    assert.equal(writes.some((w) => w.operation === "mcp.disconnect"), false, "one press never signs out");
    await panel.getByRole("button", { name: "Confirm sign out" }).click();
    await expect(panel.getByText(/You are not signed in/)).toBeVisible();

    const ref = { user: "alice", provider: "elevenlabs-mcp", connection: "voice" };
    const run = (operation) => ({ mode: "execute", ...ref, operation, arguments: {}, confirm: true });
    assert.deepEqual(writes, [{ route: "mcp.start", ...ref }, run("verify"), run("mcp.disconnect")]);
    assert.deepEqual(errors, [], `page errors: ${errors.join("; ")}`);
    await context.close();
    console.log(`PASS width=${width} MCP sign-in`);
  }
} finally {
  await browser?.close();
  preview.kill("SIGTERM");
}
