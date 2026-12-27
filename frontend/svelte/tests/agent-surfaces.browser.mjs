// Workflow studio editing (undo, save conflict, live run) and Alfa first run, on desktop and phone.
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { expect } from "@playwright/test";
import { launchChromium } from "./_browser-launch.mjs";

const reservation = createServer();
reservation.listen(0, "127.0.0.1");
await once(reservation, "listening");
const port = reservation.address().port;
await new Promise((resolve) => reservation.close(resolve));
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], { stdio: "ignore" });
const date = "2026-12-07T01:00:00.000Z";
const shots = process.env.MSO_SHOT_DIR;
const node = (id, name, type, x) => ({ id, name, type, position: { x, y: 60 }, config: {} });
const graph = { id: "check", name: "Daily checks", description: "", status: "active", inputs: {},
  nodes: [node("start", "Start", "manual", 40), node("review", "Review", "agent", 280), node("done", "Done", "output", 520)],
  edges: [{ id: "e1", source: "start", target: "review" }, { id: "e2", source: "review", target: "done" }],
  metadata: { intent: "check the host", provenance: "user" }, createdAt: date, updatedAt: date, revision: "r1" };

const revision = "b".repeat(64);
async function fixture(context, calls, account) {
  let runReads = 0;
  await context.route("**/api/**", async (route) => {
    const request = route.request(), url = new URL(request.url());
    const respond = (json, status = 200) => route.fulfill({ json, status });
    if (url.pathname === "/api/auth/me") return respond({ authenticated: true, deviceId: "agent-surfaces-01", deviceLabel: "Fixture", role: "owner" });
    if (url.pathname === "/api/config") {
      const alfa = { status: "verified", revision, expiresAt: Date.now() + 120_000, models: ["alfa"], disabled: [] };
      const providers = account.verified ? [{ id: "fixture", hasKey: true, alfa }] : [];
      return respond({ provider: "fixture", model: "alfa", hasApiKey: account.verified, providers });
    }
    if (url.pathname === "/api/models") return respond({ models: [] });
    if (url.pathname === "/api/assistant") {
      account.turns.push(request.postDataJSON());
      const text = `${"A long answer line.\n\n".repeat(60)}\`\`\`bash\nuptime\n\`\`\``;
      return route.fulfill({ body: `event: delta\ndata: ${JSON.stringify(text)}\n\nevent: done\ndata: {}\n\n`, contentType: "text/event-stream" });
    }
    if (url.pathname === "/api/threads") return respond({ threads: [] });
    if (url.pathname !== "/api/v1/workflows") return respond({}, 404);
    const run = (state) => ({ id: "run-1", graphId: "check", graphName: "Daily checks", graphRevision: "r1", state, startedAt: date, updatedAt: date,
      nodes: graph.nodes.map((n) => ({ id: n.id, name: n.name, type: n.type, state: state === "running" ? "queued" : "completed", logs: [] })) });
    if (request.method() !== "POST") {
      if (url.searchParams.has("run_id")) { runReads++; return respond(run(runReads > 1 ? "completed" : "running")); }
      return respond({ graphs: calls.created ? [calls.created, graph] : [graph] });
    }
    const body = request.postDataJSON();
    calls.push(body);
    if (body.action === "update") return respond({ error: "revision_conflict" }, 409);
    if (body.action === "create") {
      calls.created = { ...body.graph, id: "copy", createdAt: date, updatedAt: date, revision: "c1" };
      return respond({ graph: calls.created });
    }
    return respond(run("running"));
  });
}

let browser;
try {
  for (const deadline = Date.now() + 30_000; Date.now() < deadline; await delay(100)) {
    if (await fetch(base).then((r) => r.ok, () => false)) break;
  }
  browser = await launchChromium();
  for (const [width, height, colorScheme] of [[1280, 860, "light"], [390, 844, "dark"]]) {
    const calls = [], errors = [];
    const context = await browser.newContext({ viewport: { width, height }, colorScheme, reducedMotion: "reduce" });
    const account = { verified: false, turns: [] };
    await fixture(context, calls, account);
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    page.setDefaultTimeout(10_000);
    const shot = (name) => shots ? page.screenshot({ path: `${shots}/${name}-${width}.png` }) : undefined;

    await page.goto(`${base}/workflows`);
    const studio = page.getByRole("region", { name: "Workflows" });
    const review = studio.locator('[data-workflow-canvas] [role="button"]', { hasText: "Review" }).first();
    await review.focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Delete");
    await expect(review).toHaveCount(0);
    // The deleted node held focus; the shortcut must still reach this window.
    await page.keyboard.press("Control+z");
    await expect(review).toBeVisible();
    await page.keyboard.press("Control+Shift+z");
    await expect(review).toHaveCount(0);
    await studio.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(review).toBeVisible();
    await expect(studio.getByText("Unsaved changes")).toHaveCount(0);
    await studio.getByRole("button", { name: "Redo", exact: true }).click();
    await expect(review).toHaveCount(0);
    await page.keyboard.press("Control+z");
    await expect(review).toBeVisible();
    await studio.getByRole("button", { name: "Redo", exact: true }).click();

    await studio.getByRole("button", { name: "Save changes" }).click();
    await expect(studio.getByRole("alert")).toContainText("changed on the host");
    await shot("conflict");
    await studio.getByRole("button", { name: "Save as copy" }).click();
    await expect(studio.getByText("Saved your edits as a separate draft.")).toBeVisible();
    const created = calls.find((call) => call.action === "create").graph;
    assert.deepEqual(created.nodes.map((n) => n.id), ["start", "done"]);
    assert.equal(created.status, "draft");
    assert.equal(created.metadata.intent, "check the host");

    await studio.getByRole("button", { name: "Run workflow" }).click();
    await expect(studio.getByText(/^Started run/)).toBeVisible();
    // The run finishes on the host; the studio must notice without a manual refresh.
    await page.waitForRequest((r) => r.url().includes("run_id=run-1"));
    await page.waitForRequest((r) => r.url().includes("run_id=run-1"));

    await page.goto(`${base}/assistant`);
    const alfa = page.getByRole("region", { name: "Alfa Assistant" });
    const setup = alfa.getByRole("status").filter({ hasText: "Verify a connected provider in Settings" });
    await expect(setup).toBeVisible();
    await shot("alfa");
    const overflow = await alfa.evaluate((el) => el.scrollWidth - el.clientWidth);
    assert.ok(overflow <= 1, `assistant overflows by ${overflow}px at ${width}`);
    await setup.getByRole("button", { name: "Open Settings" }).click();
    await expect(page).toHaveURL(/\/settings/);
    await shot("settings");
    await expect(page.getByText("AI Models").filter({ visible: true }).first()).toBeVisible();

    await page.goto(`${base}/assistant`);
    await expect(setup).toBeVisible();
    await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true }));
    await alfa.getByRole("textbox", { name: /Message/ }).fill("How long has it been up?");
    const send = alfa.getByRole("button", { name: "Send message" });
    await expect(send).toBeDisabled();
    assert.deepEqual(account.turns, []);
    account.verified = true;
    await setup.getByRole("button", { name: "Check again" }).click();
    await expect(send).toBeEnabled();
    await send.click();
    await alfa.locator(".md-copy-btn").click();
    assert.deepEqual(account.turns.map(t => [t.model, t.modelRevision]), [["fixture/alfa", revision]]);
    await expect(alfa.getByRole("button", { name: "Copy failed" })).toBeVisible();
    const log = alfa.getByRole("log");
    const gap = () => log.evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight));
    await expect.poll(gap).toBeLessThan(2);
    await page.setViewportSize({ width, height: height - 300 });
    await expect.poll(gap).toBeLessThan(2);
    await page.setViewportSize({ width, height });
    await alfa.getByRole("button", { name: "New chat" }).filter({ visible: true }).first().click();
    await expect(alfa.locator(".md-copy-btn")).toHaveCount(0);
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log("agent surfaces browser checks passed");
} finally {
  await browser?.close();
  server.kill();
}
