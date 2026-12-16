import { test } from "node:test";
import assert from "node:assert/strict";
import { workspaceAppForPath } from "../src/lib/shell/shell-registry.ts";
import {
  ApiError,
  connectCamoufoxViewer,
  probeCamoufoxViewer,
  readCamoufoxSession,
  readCamoufoxStatus,
  safeViewerHref,
  setCamoufoxPower,
} from "../src/lib/runtime-apps/runtime-apps-api.ts";

const signal = new AbortController().signal;
const bridge = { surface: "rust-host" as const, apiBaseOrigin: "http://127.0.0.1:4173" };
const jsonOf = (body: unknown, status = 200): typeof fetch => async () => Response.json(body, { status });

test("MCP's browser links still open the Camoufox workspace", () => {
  assert.deepEqual(workspaceAppForPath("/browser"), { app: "camoufox" });
  assert.deepEqual(workspaceAppForPath("/camoufox"), { app: "camoufox" });
  assert.equal(workspaceAppForPath("/browser/another-path"), null);
});

test("readCamoufoxStatus parses backend and optional status fields and rejects malformed data", async () => {
  const fetcher: typeof fetch = async (input, init) => {
    assert.equal(input, "/api/v1/camoufox/service");
    assert.equal(init?.method, "GET");
    assert.equal(init?.cache, "no-store");
    assert.equal(init?.credentials, "same-origin");
    return Response.json({
      running: true, enabled: false, installed: true, viewerReady: true,
      activeState: "active", unit: "camoufox-vnc.service", detail: "running",
    });
  };
  const status = await readCamoufoxStatus(signal, fetcher);
  assert.deepEqual(status, {
    running: true, enabled: false, installed: true, viewerReady: true,
    activeState: "active", unit: "camoufox-vnc.service", detail: "running",
  });
  const offline = await readCamoufoxStatus(signal, jsonOf({
    running: false, enabled: false, installed: false, bus: "unavailable",
    detail: "The user service bus is unreachable.",
  }));
  assert.equal(offline.bus, "unavailable");
  assert.match(offline.detail ?? "", /bus/);
  for (const bad of [null, [], {}, { running: "yes" }, { running: true, enabled: 1 }, { running: true, bus: "missing" }]) {
    await assert.rejects(readCamoufoxStatus(signal, jsonOf(bad)), /Camoufox status response is invalid/);
  }
});

test("setCamoufoxPower posts start and stop actions via shell bridge", async () => {
  for (const action of ["start", "stop"] as const) {
    const fetcher: typeof fetch = async (input, init) => {
      assert.equal(input, "http://127.0.0.1:4173/api/v1/camoufox/service");
      assert.equal(init?.method, "POST");
      assert.equal(init?.credentials, "include");
      assert.equal(init?.body, JSON.stringify({ action }));
      return Response.json({ running: action === "start", enabled: false, installed: true });
    };
    const result = await setCamoufoxPower(action, signal, fetcher, bridge);
    assert.equal(result.running, action === "start");
  }
});

test("readCamoufoxSession strips raw password and viewerTicket from returned UI object", async () => {
  const secretPass = "super-secret-vnc-password-123";
  const secretTicket = "signed-ticket-token-xyz";
  const withPass = await readCamoufoxSession(signal, jsonOf({
    password: secretPass, viewerTicket: secretTicket,
    viewerOrigin: "https://vnc.example.com", viewerPathPrefix: "/_mso-camoufox",
  }));
  assert.deepEqual(withPass, {
    hasPassword: true, viewerOrigin: "https://vnc.example.com", viewerPathPrefix: "/_mso-camoufox",
  });
  assert.equal("password" in withPass, false);
  assert.equal("viewerTicket" in withPass, false);
  const serialized = JSON.stringify(withPass);
  assert.equal(serialized.includes(secretPass), false);
  assert.equal(serialized.includes(secretTicket), false);

  const noPass = await readCamoufoxSession(signal, jsonOf({
    password: null, viewerTicket: secretTicket, viewerOrigin: "https://vnc.example.com",
    viewerPathPrefix: "/_mso-camoufox", reason: "no_password_file",
  }));
  assert.equal(noPass.hasPassword, false);
  assert.equal("reason" in noPass, false);
});

test("viewer probe is read-only and validates private-route results independently of reachability", async () => {
  const response = { reachable: false, state: "client-only", clientOnly: true, message: "Browser check required" };
  const result = await probeCamoufoxViewer(signal, async (url, init) => {
    assert.equal(url, "/api/v1/camoufox/service?probe=viewer");
    assert.equal(init?.method, "GET");
    return Response.json(response);
  });
  assert.equal(result.state, "client-only");
  assert.equal(result.reachable, false);
  await assert.rejects(probeCamoufoxViewer(signal, jsonOf({ ...response, reachable: true })), ApiError);
  await assert.rejects(probeCamoufoxViewer(signal, jsonOf({ ...response, clientOnly: false })), ApiError);
});

test("Camoufox exchange targets only the isolated HTTPS viewer and keeps the ticket in the fragment", async () => {
  const cockpit = "https://mso.example.com";
  const body = {
    hasPassword: true, viewerOrigin: "https://vnc.example.com",
    viewerTicket: "fixture-viewer-ticket-0123456789abcdef",
    viewerPathPrefix: "/_mso-camoufox",
  };
  const connection = await connectCamoufoxViewer(cockpit, signal, async (url, init) => {
    assert.equal(url, "/api/v1/camoufox/session?mode=viewer");
    assert.equal(init?.method, "GET");
    return Response.json(body);
  });
  const target = new URL(connection.src);
  assert.equal(connection.hasPassword, true);
  assert.equal(target.origin, body.viewerOrigin);
  assert.equal(target.pathname, "/_mso-camoufox/vnc.html");
  assert.equal(target.searchParams.get("path"), "_mso-camoufox/websockify");
  assert.equal(target.searchParams.has("viewer_ticket"), false);
  assert.equal(new URLSearchParams(target.hash.slice(1)).get("viewer_ticket"), body.viewerTicket);
  for (const override of [
    { viewerOrigin: cockpit }, { viewerOrigin: "http://vnc.example.com" },
    { viewerOrigin: "https://vnc.example.com/other" }, { viewerOrigin: "https://vnc.example.com/?redirect=x" },
    { viewerPathPrefix: "/other" }, { viewerTicket: "" },
  ]) await assert.rejects(connectCamoufoxViewer(cockpit, signal, jsonOf({ ...body, ...override })), ApiError);
});

test("safeViewerHref validates http(s) origin and path prefix safely", () => {
  assert.equal(safeViewerHref("https://vnc.example.com", "/_mso-camoufox"), "https://vnc.example.com/_mso-camoufox");
  assert.equal(safeViewerHref("http://127.0.0.1:6080", null), "http://127.0.0.1:6080/");
  for (const [origin, prefix] of [
    ["javascript:alert(1)", "/vnc"],
    ["data:text/html,hi", null],
    ["https://user:pass@vnc.example.com", "/vnc"],
    ["https://vnc.example.com", "//evil.example.com"],
    ["https://vnc.example.com", "https://evil.example.com"],
  ] as const) {
    assert.equal(safeViewerHref(origin, prefix), null);
  }
});
