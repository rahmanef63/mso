import assert from "node:assert/strict";
import { runSectionCases } from "./_settings-sections-harness.mjs";

// Refreshing after a write must not hide its result or throw away work in progress.
const fail = () => ({ status: 500, body: { error: "backend restarting" } });
const scan = { files: 1, bytes: 10, missing: 0, rejected: 0, excluded: 0, truncated: false };
const summary = { id: "snap-one", state: "snapshot", createdAt: "2026-01-01T00:00:00Z", directory: "/d", manifestSha256: "a".repeat(64), scan, compressedBytes: 5 };

await runSectionCases({
  "AI models: a failed reload after a save keeps the page and the success notice": async (open) => {
    let saved = false;
    const page = await open("models", {
      "GET /api/config": () => (saved ? fail() : { body: { provider: "anthropic", model: "m", providers: [{ id: "groq", kind: "builtin", hasKey: true, masked: "g" }], tokenSaver: "off" } }),
      "DELETE /api/config": () => { saved = true; return { body: { ok: true } }; },
      "GET /api/models/providers": () => ({ body: { providers: [] } }), "GET /api/models": () => ({ body: { models: [] } }),
    });
    await page.getByRole("button", { name: /disconnect/i }).first().click();
    await page.getByRole("button", { name: /confirm/i }).first().click();
    await page.getByText("backend restarting").waitFor();
    assert.equal(await page.getByText('Disconnected provider "groq".').isVisible(), true);
    assert.equal(await page.locator("#ai-token-saver").isVisible(), true);
  },
  "sign-in: a cancelled poll cannot end the next attempt": async (open) => {
    let polls = 0;
    let release;
    const page = await open("models", {
      "GET /api/config": () => ({ body: { provider: "anthropic", model: "m", providers: [], tokenSaver: "off" } }),
      "GET /api/models/providers": () => ({ body: { providers: [] } }), "GET /api/models": () => ({ body: { models: [] } }),
      "POST /api/oauth/openai": async (request) => {
        if (request.postDataJSON().action === "start") {
          return { body: { verificationUrl: "https://example.com/device", userCode: "ABCD-1234", intervalMs: 3000 } };
        }
        if (++polls > 1) return { body: { status: "pending" } };
        await new Promise((done) => { release = done; });
        return { status: 400, body: { error: "no_flow" } };
      },
    });
    await page.evaluate(() => { window.open = () => null; });
    const card = page.locator("[data-oauth-state]");
    await card.getByRole("button", { name: /connect|sign in/i }).first().click();
    await page.getByText("ABCD-1234").waitFor();
    while (!release) await page.waitForTimeout(100);
    await card.getByRole("button", { name: /cancel/i }).click();
    await card.getByRole("button", { name: /connect|sign in/i }).first().click();
    await page.getByText("ABCD-1234").waitFor();
    release();
    await page.waitForTimeout(500);
    assert.equal(await card.getAttribute("data-oauth-state"), "waiting");
    assert.equal(await page.getByText("The sign-in attempt expired").count(), 0);
  },
  "memory backup: a new snapshot appears in the saved list": async (open) => {
    let created = false;
    const page = await open("memory", {
      "GET /api/memory": () => ({ body: { memories: [] } }),
      "GET /api/v1/sys/memory-backup": (request) => ({ body: request.url().includes("view=history")
        ? { items: created ? [{ id: "snap-one", status: "readable", snapshot: summary, integrity: "not-recorded" }] : [], nextOffset: null } : scan }),
      "POST /api/v1/sys/memory-backup": () => { created = true; return { body: summary }; },
    });
    await page.getByRole("button", { name: "Create backup snapshot" }).click();
    await page.getByRole("button", { name: "Confirm create snapshot" }).click();
    await page.getByText("Saved Snapshots (1)").waitFor({ timeout: 4_000 });
  },
  "memory backup: an unreadable history is an error, not an empty list": async (open) => {
    const page = await open("memory", {
      "GET /api/memory": () => ({ body: { memories: [] } }),
      "GET /api/v1/sys/memory-backup": (request) => (request.url().includes("view=history") ? fail() : { body: scan }),
    });
    await page.getByText("backend restarting").waitFor({ timeout: 4_000 });
    assert.equal(await page.getByText(/No saved backup snapshots/).count(), 0);
  },
});
