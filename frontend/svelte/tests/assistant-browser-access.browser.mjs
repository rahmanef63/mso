import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { createServer as net } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { expect } from "@playwright/test";
import { launchChromium } from "./_browser-launch.mjs";

// The owner grants, pauses, resumes and revokes a saved profile's browser. The backend is synthetic;
// scripts/e2e/agent-browser-profile-real.ts covers the server side with a real browser.
const profile = { id: "p1", revision: 1, enabled: true, config: { name: "Site tester", avatar: "ST", instructions: "Check the staging form.", runtime: "mso-readonly", model: { provider: "fixture", model: "fixture" }, tools: ["fs_read"] } };
let grants = [], posts = [];
const backend = createServer(async (req, res) => {
  const { pathname } = new URL(req.url ?? "/", "http://x"), json = (value) => res.end(JSON.stringify(value));
  res.setHeader("Content-Type", "application/json"); res.setHeader("Cache-Control", "no-store");
  if (pathname === "/api/auth/me") return json({ authenticated: true, deviceId: "fx", deviceLabel: "Fixture", role: "owner" });
  if (pathname === "/api/v1/agent-profiles") return json({ store: { version: 1, revision: 1, defaultProfileId: "p1", profiles: [profile] }, selectedModel: {}, tools: [] });
  if (pathname !== "/api/v1/agent-profiles/browser") return json({});
  if (req.method === "POST") {
    let text = ""; for await (const chunk of req) text += chunk;
    const body = JSON.parse(text); posts.push(body);
    if (body.action === "grant") grants = [{ ...body, id: "g1", state: "active", expired: false, live: false, expiresAt: new Date(Date.now() + 3_600_000).toISOString() }];
    else grants[0].state = { takeover: "paused", resume: "active", revoke: "revoked" }[body.action];
  }
  return json({ available: true, grants });
});

let browser, preview;
try {
  backend.listen(0, "127.0.0.1"); await once(backend, "listening");
  const probe = net(); probe.listen(0, "127.0.0.1"); await once(probe, "listening");
  const port = probe.address().port; await new Promise((resolve) => probe.close(resolve));
  preview = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], { env: { ...process.env, MSO_SVELTE_API_ORIGIN: `http://127.0.0.1:${backend.address().port}` }, stdio: "ignore" });
  const base = `http://127.0.0.1:${port}`;
  let up = false; for (let i = 0; i < 200 && !up; i += 1) { up = await fetch(base).then((r) => r.ok, () => false); if (!up) await delay(100); }
  assert.ok(up, "preview did not start");
  browser = await launchChromium();
  for (const [width, height, colorScheme] of [[1440, 900, "light"], [390, 844, "dark"]]) {
    grants = []; posts = [];
    const page = await browser.newPage({ viewport: { width, height }, colorScheme }), errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${base}/assistant`);
    const alfa = page.getByRole("region", { name: "Alfa Assistant" });
    const card = alfa.locator("button.item-card", { hasText: "Site tester" });
    const showProfiles = async () => {
      const profiles = alfa.getByRole("tab", { name: "Profiles" });
      if (!await profiles.isVisible()) await alfa.getByRole("button", { name: /Inspector, profiles/i }).click();
      await profiles.click();
    };
    await expect(alfa.getByRole("textbox", { name: /Message/ })).toBeVisible();
    await showProfiles(); await card.click();
    // On a phone, choosing a profile closes the panel.
    if (width < 641) { await expect(card).toBeHidden(); await showProfiles(); }

    const access = alfa.getByRole("region", { name: "Browser access" });
    await expect(access.getByRole("status")).toHaveText("Off");
    await access.getByRole("button", { name: "Grant access" }).click();
    await access.getByLabel("Project ID").fill("my-site");
    await access.getByLabel("Page address").fill("https://staging.example.com/");
    await access.getByRole("button", { name: "Add control" }).click();
    await access.getByLabel("Control 1 label").fill("Save");
    await access.getByRole("button", { name: "Grant access" }).click();
    await expect(access.getByRole("status")).toHaveText("Allowed");
    await access.getByRole("button", { name: "Pause" }).click();
    await expect(access.getByRole("status")).toHaveText("Paused by you");
    await access.getByRole("button", { name: "Resume" }).click();
    await expect(access.getByRole("status")).toHaveText("Allowed");
    await access.getByRole("button", { name: "Revoke" }).click();
    await expect(access.getByRole("status")).toHaveText("Revoked");
    await expect(access.getByRole("button", { name: "Resume" })).toHaveCount(0);

    assert.deepEqual(posts.map((body) => body.action), ["grant", "takeover", "resume", "revoke"]);
    assert.deepEqual(posts[0].controls, { save: { role: "button", name: "Save", action: "click" } });
    assert.ok(await access.evaluate((el) => el.scrollWidth - el.clientWidth) <= 1, `overflow at ${width}`);
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log("assistant browser access: ok");
} finally { await browser?.close(); preview?.kill(); backend.close(); backend.closeAllConnections(); }
