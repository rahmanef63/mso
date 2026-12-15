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
await new Promise(resolve => reservation.close(resolve));
const base = "http://127.0.0.1:" + port;
const server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  stdio: ["ignore", "pipe", "pipe"],
});
let output = "", browser, observed;
server.stdout.on("data", chunk => { output += chunk; });
server.stderr.on("data", chunk => { output += chunk; });
const date = "2026-12-07T01:00:00.000Z";
const saved = { id: "review", graphId: "check", graphName: "Daily checks", graphRevision: "rev", state: "failed", startedAt: date, updatedAt: date, failedNodeName: "Research" };
const session = "20261207_010000_0aa0000a";
const resource = { id: "shot_111122223333444455556666", filename: "research.json", kind: "report", project: "checks",
  feature: "Research report", createdAt: date, bytes: 2000, sessionId: session, sessionName: "research", sessionTitle: "Morning report", source: "mcp" };
const owner = { authenticated: true, deviceId: "workspace-owner-0001", deviceLabel: "Workspace fixture", role: "owner" };
const canonical = { id: "check", name: "Daily checks", description: "", status: "active", inputs: {},
  nodes: [{ id: "manual", name: "Start", type: "manual", position: { x: 0, y: 0 }, config: {} }],
  edges: [], metadata: {}, createdAt: date, updatedAt: date, revision: "r1" };

async function installFixture(context, role = "owner") {
  let schedule;
  await context.route("**/api/**", async route => {
    const request = route.request(), url = new URL(request.url()), query = url.searchParams;
    const respond = json => route.fulfill({ json });
    if (url.pathname === "/api/auth/me") return respond({ ...owner, role });
    if (url.pathname === "/api/v1/sys/stats") return respond({ cpu: { pct: 12, cores: 4 },
      mem: { used: 1024 ** 3, total: 4 * 1024 ** 3 }, disk: { used: 2 * 1024 ** 3, total: 8 * 1024 ** 3 }, uptime: 100 });
    if (url.pathname === "/api/v1/workflows") {
      if (request.method() === "POST") {
        const body = request.postDataJSON();
        if (body.action === "create") {
          assert.equal(body.graph.nodes[0].config.mode, "cron");
          assert.equal(body.graph.nodes[1].config.workflowId, "check");
          schedule = { ...body.graph, id: "scheduled", createdAt: date, updatedAt: date, revision: "new-r1" };
          return respond({ graph: schedule });
        }
        if (body.action === "schedule_toggle") {
          assert.equal(body.expected_revision, schedule.revision);
          schedule = { ...schedule, revision: "new-r2", nodes: schedule.nodes.map(node => node.id === body.node_id ? { ...node, disabled: body.disabled } : node) };
          return respond({ graph: schedule });
        }
        if (body.action === "schedule_update") {
          assert.equal(body.expected_revision, schedule.revision);
          assert.equal(body.node_id, "when");
          // Cadence-only edit: the action node must arrive untouched.
          schedule = { ...schedule, revision: "new-r3", nodes: schedule.nodes.map(node => node.id === body.node_id ? { ...node, config: body.config } : node) };
          return respond({ graph: schedule });
        }
      }
      if (query.get("schedule_next") === "1") {
        return respond({ next: schedule ? { scheduled: { when: schedule.nodes[0].disabled ? null : "2026-12-08T01:00:00.000Z" } } : {} });
      }
      if (query.has("run_id")) return respond({ ...saved, error: "The peer needs more input.", nodes: [
        { id: "research", name: "Research", type: "agent", state: "failed", logs: ["Peer requested input."] },
        { id: "review", name: "Review", type: "agent", state: "blocked", logs: [] },
      ] });
      if (query.has("runs")) return respond({ runs: [saved], total: 1 });
      return respond({ graphs: schedule ? [schedule, canonical] : [canonical] });
    }
    if (url.pathname === "/api/v1/organization") return respond({ chart: { seats: [] } });
    if (url.pathname === "/api/v1/agent-sessions" && query.get("view") === "resources") {
      if (query.has("artifact")) {
        if (query.get("mode") === "preview") return respond({ text: '{"result":"research ready"}', truncated: false });
        return route.fulfill({ body: '{"result":"research ready"}', headers: { "Content-Type": "application/json", "Content-Disposition": 'attachment; filename="research.json"' } });
      }
      return respond({ resources: query.get("q") === "nonmatching" ? [] : [resource], unavailableSources: 0, nextBefore: null });
    }
    if (url.pathname === "/api/v1/local-agents") {
      return respond(query.has("inbox") ? { messages: [{ id: "reply1", senderLabel: "Research", text: "Review is ready.", intent: "reply", state: "delivered", createdAt: date }] } :
        { agents: [{ id: session, label: "@research", status: "idle", queuedCount: 2, consumerConnected: true, standbyArmed: false }] });
    }
    return route.fulfill({ status: 404, json: {} });
  });
}

try {
  let ready = false;
  for (const deadline = Date.now() + 30_000; Date.now() < deadline; ) {
    try { ready = (await fetch(base)).ok; } catch { /* Preview starting */ }
    if (ready) break;
    await delay(100);
  }
  assert.ok(ready, output);
  browser = await launchChromium();
  for (const [width, height, colorScheme] of [[1366, 900, "dark"], [390, 844, "light"]]) {
    const context = await browser.newContext({ viewport: { width, height }, colorScheme, timezoneId: "Asia/Jakarta", acceptDownloads: true, reducedMotion: "reduce" });
    await installFixture(context);
    const page = observed = await context.newPage(), errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.setDefaultTimeout(12_000);
    await page.goto(base + "/task-scheduler");
    const scheduler = page.getByRole("region", { name: "Task Scheduler" });
    await expect(scheduler.getByText("No saved schedules.")).toBeVisible();
    await scheduler.getByLabel("Schedule name").fill("Morning review");
    await scheduler.getByLabel("Workflow", { exact: true }).selectOption("check");
    await expect(scheduler.locator(".review")).toContainText("Daily at 08:00");
    await scheduler.getByLabel("Frequency").selectOption("interval");
    await scheduler.getByLabel("Minutes between runs").fill("1");
    await expect(scheduler.locator(".review")).toContainText("Every minute");
    await scheduler.getByLabel("Frequency").selectOption("daily");
    await scheduler.getByRole("button", { name: "Save and activate" }).click();
    await expect(scheduler.getByText("Schedule activated.")).toBeVisible();
    await scheduler.getByRole("button", { name: "Pause", exact: true }).click();
    await expect(scheduler.getByText("Paused", { exact: true })).toBeVisible();
    // A paused schedule must not advertise an upcoming run.
    await expect(scheduler.getByText("Paused, so nothing is scheduled.")).toBeVisible();
    await page.reload();
    await expect(scheduler.getByRole("button", { name: "Resume", exact: true })).toBeVisible();
    await scheduler.getByRole("button", { name: "Resume", exact: true }).click();
    await expect(scheduler.getByText("Enabled", { exact: true })).toBeVisible();
    // Honest next-run preview comes from the same decision function the scheduler ticks with.
    await expect(scheduler.getByText(/^Next run /)).toBeVisible();
    // Cadence edit is a new capability: change only "when", keep the action and revision check.
    await scheduler.getByRole("button", { name: "Edit cadence" }).click();
    const cadence = scheduler.locator("form.cadence-form");
    await cadence.getByLabel("Frequency").selectOption("interval");
    await cadence.getByLabel("Minutes between runs").fill("45");
    await cadence.getByRole("button", { name: "Save cadence" }).click();
    await expect(scheduler.getByText("Schedule cadence updated.")).toBeVisible();
    await expect(scheduler.getByText("Every 45 minutes", { exact: true })).toBeVisible();
    await expect(scheduler.locator("form.cadence-form")).toHaveCount(0);

    await page.goto(base + "/task-manager");
    const manager = page.getByRole("region", { name: "Task Manager" });
    await manager.getByLabel("Filter runs", { exact: true }).fill("missing workflow");
    await manager.getByRole("button", { name: "Clear filters" }).click();
    await manager.getByRole("button", { name: /Daily checks/ }).click();
    await expect(manager.getByText("The peer needs more input.")).toBeVisible();
    await expect(manager.getByText("blocked", { exact: true })).toBeVisible();
    await manager.getByRole("button", { name: "Retry run" }).click();
    await expect(manager.getByText("Start a new run from the first step?")).toBeVisible();
    await manager.getByRole("button", { name: "Cancel", exact: true }).click();
    await manager.getByRole("button", { name: "Local inbox" }).click();
    await manager.getByLabel("Agent", { exact: true }).selectOption(session);
    await expect(manager.getByText("Review is ready.")).toBeVisible();

    await page.goto(base + "/explorer");
    const explorer = page.getByRole("region", { name: "Explorer" });
    const report = explorer.getByRole("button", { name: /Research report/ });
    await report.focus();
    await page.keyboard.press("Enter");
    await expect(explorer.getByText('{"result":"research ready"}')).toBeVisible();
    const downloadPromise = page.waitForEvent("download");
    await explorer.getByRole("link", { name: "Download" }).click();
    assert.equal((await downloadPromise).suggestedFilename(), "research.json");
    await explorer.getByRole("button", { name: "Close preview" }).click();
    await explorer.getByRole("searchbox").fill("nonmatching");
    await explorer.getByRole("button", { name: "Search", exact: true }).click();
    await expect(explorer.getByText("No matching resources.")).toBeVisible();
    assert.deepEqual(errors, []);
    console.log(`PASS Task Scheduler, Task Manager, and Explorer: ${width}×${height}, ${colorScheme}`);
    await context.close();
  }

  const viewer = await browser.newContext();
  await installFixture(viewer, "viewer");
  const page = observed = await viewer.newPage();
  await page.goto(base + "/explorer");
  await expect(page.getByText("This app is unavailable for your current role.")).toBeVisible();
  await page.goto(base + "/task-scheduler");
  await expect(page.getByText("This app is unavailable for your current role.")).toBeVisible();
  await viewer.close();
  console.log("PASS Viewer restrictions");
} catch (error) {
  if (observed && !observed.isClosed()) console.error("First failure", observed.url(), (await observed.locator("body").innerText()).slice(0, 3000));
  throw error;
} finally {
  await browser?.close();
  server.kill("SIGTERM");
}
