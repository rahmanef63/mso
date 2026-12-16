import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ApiError,
  n8nEmbedSrc,
  readCamoufoxSession,
  readCamoufoxStatus,
  readDesktopContainers,
  readN8nApp,
  resolveDesktopScreenshotUrl,
  runDesktopLifecycle,
  sanitizeLogLines,
  setCamoufoxPower,
  type DesktopContainerItem,
  type ManagedAppItem,
} from "../src/lib/runtime-apps/runtime-apps-api.ts";

const signal = new AbortController().signal;
const bridge = { surface: "rust-host" as const, apiBaseOrigin: "http://127.0.0.1:4173" };
const jsonOf = (body: unknown, status = 200): typeof fetch => async () => Response.json(body, { status });

const sampleContainer: DesktopContainerItem = {
  id: "a1b2c3d4e5f6",
  name: "grokbot-desktop-alpha",
  state: "running",
  status: "Up 12 minutes",
  labels: { user: "rahman", bot: "alpha" },
  created: "2026-11-22 08:00:00 +0000 UTC",
  ports: "127.0.0.1:5901->5901/tcp",
};

const sampleN8n: ManagedAppItem = {
  id: "n8n", name: "n8n", description: "Workflow automation engine", installed: true,
  installationType: "docker", state: "running", healthy: true, version: "1.82.0",
  dashboardAvailable: true, publicDashboardUrl: "https://n8n.example.com",
  supportedActions: ["start", "stop", "restart"], diagnostic: null, domainDiagnostic: null,
};

test("n8n mounts only a separate HTTPS editor", () => {
  const cockpit = "https://mso.example.com";
  assert.equal(n8nEmbedSrc("https://n8n.example.com/editor#workflow", cockpit), "https://n8n.example.com/editor#workflow");
  assert.equal(n8nEmbedSrc(`${cockpit}/editor`, cockpit), null);
  assert.equal(n8nEmbedSrc("http://n8n.example.com/editor", cockpit), null);
  assert.equal(n8nEmbedSrc("javascript:alert(1)", cockpit), null);
});

test("readDesktopContainers and runDesktopLifecycle validate real DTOs and sanitize logs", async () => {
  const list = await readDesktopContainers(signal, jsonOf({ containers: [sampleContainer] }));
  assert.deepEqual(list, { containers: [sampleContainer] });
  for (const bad of [null, {}, { containers: [null] }, { containers: [{ ...sampleContainer, id: " " }] }]) {
    await assert.rejects(readDesktopContainers(signal, jsonOf(bad)), /desktop containers response is invalid/);
  }

  const logFetcher: typeof fetch = async (input, init) => {
    assert.equal(input, "/api/v1/desktop/lifecycle");
    assert.equal(init?.method, "POST");
    assert.equal(init?.body, JSON.stringify({ container: "grokbot-desktop-alpha", action: "logs", lines: 50 }));
    return Response.json({
      action: "logs", container: "grokbot-desktop-alpha", state: sampleContainer,
      logs: ["\u001b[32mready\u001b[0m", "line\u0007two"],
    });
  };
  const logRes = await runDesktopLifecycle("grokbot-desktop-alpha", "logs", signal, logFetcher, undefined, 50);
  assert.equal(logRes.action, "logs");
  assert.equal(sanitizeLogLines(logRes.logs ?? []), "ready\nlinetwo");

  const stopRes = await runDesktopLifecycle("grokbot-desktop-alpha", "stop", signal, jsonOf({
    action: "stop", container: "grokbot-desktop-alpha", state: { ...sampleContainer, state: "exited" },
  }));
  assert.equal(stopRes.state?.state, "exited");
});

test("resolveDesktopScreenshotUrl encodes container and supports bridge and optional screen", () => {
  const webBridge = { surface: "web" as const, apiBaseOrigin: null };
  assert.equal(
    resolveDesktopScreenshotUrl("grokbot desktop/1", webBridge),
    "/api/v1/desktop/screenshot?container=grokbot%20desktop%2F1",
  );
  assert.equal(
    resolveDesktopScreenshotUrl("grokbot-desktop-alpha", bridge, ":99"),
    "http://127.0.0.1:4173/api/v1/desktop/screenshot?container=grokbot-desktop-alpha&screen=%3A99",
  );
  assert.throws(() => resolveDesktopScreenshotUrl("   ", webBridge), ApiError);
});

test("readN8nApp finds n8n entry from managed apps or returns null when absent", async () => {
  const other: ManagedAppItem = { ...sampleN8n, id: "hermes", name: "Hermes" };
  assert.deepEqual(await readN8nApp(signal, jsonOf({ apps: [other, sampleN8n] })), sampleN8n);
  assert.equal(await readN8nApp(signal, jsonOf({ apps: [other] })), null);
});

test("401/403/429/502/503 and HTML fallback fail safely without leaking upstream body", async () => {
  const htmlFetch: typeof fetch = async () => new Response("<html>fallback</html>", {
    status: 200, headers: { "Content-Type": "text/html" },
  });
  const calls = [
    () => readCamoufoxStatus(signal, htmlFetch),
    () => setCamoufoxPower("start", signal, htmlFetch),
    () => readCamoufoxSession(signal, htmlFetch),
    () => readDesktopContainers(signal, htmlFetch),
    () => runDesktopLifecycle("grokbot-desktop-alpha", "restart", signal, htmlFetch),
    () => readN8nApp(signal, htmlFetch),
  ];
  for (const run of calls) {
    await assert.rejects(run, (err: unknown) => err instanceof ApiError && err.status === 502 && /API is unavailable/.test(err.message));
  }

  for (const status of [401, 403, 429, 502, 503]) {
    const errFetch: typeof fetch = async () => Response.json({ error: "secret internal stack trace" }, { status });
    for (const run of [
      () => readCamoufoxStatus(signal, errFetch),
      () => readCamoufoxSession(signal, errFetch),
      () => readDesktopContainers(signal, errFetch),
      () => runDesktopLifecycle("grokbot-desktop-alpha", "start", signal, errFetch),
      () => readN8nApp(signal, errFetch),
    ]) {
      await assert.rejects(
        run,
        (err: unknown) => err instanceof ApiError && err.status === status && !err.message.includes("secret internal stack trace"),
      );
    }
  }
});
