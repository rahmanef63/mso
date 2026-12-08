import { describe, expect, it, afterAll, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";

const testDir = await mkdtemp(path.join(os.tmpdir(), "mso-orca-test-"));
process.env.NEXT_PUBLIC_MANAGED_APP_HOST_TEMPLATE = "{id}.mso.example.com";
process.env.OS_DEVICE_STORE = path.join(testDir, "devices.json");
process.env.OS_SESSION_SECRET = "s".repeat(32);

const { contentSecurityPolicy } = await import("./proxy-csp");
const { isServiceWorkerRequest } = await import("./proxy-headers");
const { socketPolicy } = await import("./socket-policy");
const { createManagedAppCookie } = await import("./session");
const devices = await import("@/lib/auth/device-store");

describe("Orca CSP containment and capabilities", () => {
  const PREFIX_URL = "https://orca.mso.example.com/";
  const COCKPIT = "https://mso.example.com";

  it("adds worker-src app root and wasm-unsafe-eval for Orca only", () => {
    const csp = contentSecurityPolicy(PREFIX_URL, undefined, {
      cockpitOrigin: COCKPIT,
      appId: "orca",
    });

    // Orca must allow its app root for dedicated/shared workers, plus blob:
    expect(csp).toContain(`worker-src ${PREFIX_URL} blob:`);
    // Orca must allow wasm-unsafe-eval in script-src
    expect(csp).toContain(`script-src ${PREFIX_URL} 'unsafe-inline' blob: 'wasm-unsafe-eval'`);
    // Orca must NEVER allow unsafe-eval
    expect(csp).not.toContain("'unsafe-eval'");
  });

  it("preserves strict blob-only worker-src and no wasm for non-Orca apps", () => {
    const hermesCsp = contentSecurityPolicy("https://hermes.mso.example.com/", undefined, {
      cockpitOrigin: COCKPIT,
      appId: "hermes",
    });
    expect(hermesCsp).toContain("worker-src blob:");
    expect(hermesCsp).not.toContain("https://hermes.mso.example.com/ blob:");
    expect(hermesCsp).not.toContain("wasm-unsafe-eval");
    expect(hermesCsp).not.toContain("unsafe-eval");

    const defaultCsp = contentSecurityPolicy(PREFIX_URL, undefined, {
      cockpitOrigin: COCKPIT,
    });
    expect(defaultCsp).toContain("worker-src blob:");
    expect(defaultCsp).not.toContain("wasm-unsafe-eval");
  });

  it("refuses upstream attempts to widen Orca script-src with unsafe-eval", () => {
    const upstreamWithEval = "default-src 'self'; script-src 'self' 'unsafe-eval' https://evil.example";
    const csp = contentSecurityPolicy(PREFIX_URL, upstreamWithEval, {
      cockpitOrigin: COCKPIT,
      appId: "orca",
    });
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).not.toContain("https://evil.example");
  });
});

describe("Service Worker fetch rejection", () => {
  it("rejects Sec-Fetch-Dest serviceworker regardless of requested path or extension", () => {
    expect(isServiceWorkerRequest(["assets", "foo.js"], "serviceworker")).toBe(true);
    expect(isServiceWorkerRequest(["assets", "bundle.min.js"], "ServiceWorker")).toBe(true);
    expect(isServiceWorkerRequest(["main.wasm"], "serviceworker")).toBe(true);
  });

  it("retains conventional filename defense even without Sec-Fetch-Dest", () => {
    expect(isServiceWorkerRequest(["sw.js"], null)).toBe(true);
    expect(isServiceWorkerRequest(["service-worker.js"], undefined)).toBe(true);
    expect(isServiceWorkerRequest(["serviceworker.js"], "")).toBe(true);
  });

  it("permits regular dedicated and shared worker requests for Orca", () => {
    expect(isServiceWorkerRequest(["assets", "editor.worker.js"], "worker")).toBe(false);
    expect(isServiceWorkerRequest(["shared.js"], "sharedworker")).toBe(false);
    expect(isServiceWorkerRequest(["assets", "normal.js"], "script")).toBe(false);
  });
});

describe("Orca WebSocket upgrade Origin validation", () => {
  afterAll(async () => {
    delete process.env.OS_DEVICE_STORE;
    delete process.env.OS_SESSION_SECRET;
    delete process.env.NEXT_PUBLIC_MANAGED_APP_HOST_TEMPLATE;
    await rm(testDir, { recursive: true, force: true });
  });

  it("permits Orca WS upgrade only for owner with exact same-origin HTTPS Origin", async () => {
    const id = "a".repeat(32);
    await devices.approveDevice(id, "owner", "owner");
    await devices.approveDevice("b".repeat(32), "backup-owner", "owner");
    const opId = "d".repeat(32);
    await devices.approveDevice(opId, "operator", "operator");
    const issued = Date.now();
    const policy = await devices.currentSessionPolicy("host");
    const makeCookie = (app: "orca" | "hermes", deviceId: string, now = issued, pol = policy) =>
      createManagedAppCookie(app, {
        device_id: deviceId,
        issued_at: now,
        expires_at: now + 60_000,
        cookie_scope: pol.scope,
        cookie_epoch: pol.epoch,
      }, process.env.OS_SESSION_SECRET!);
    const cookie = makeCookie("orca", id);
    const opCookie = makeCookie("orca", opId);
    const orcaWs = (headers: Record<string, string>) =>
      new NextRequest("https://orca.mso.example.com/socket?orca-client=web", {
        headers: { host: "orca.mso.example.com", upgrade: "websocket", connection: "Upgrade", cookie: `__Host-mso-managed-app=${cookie}`, ...headers },
      });

    // Valid same-origin request
    const valid = orcaWs({ origin: "https://orca.mso.example.com", authorization: "bearer-token-should-be-stripped" });
    const ready = {
      available: true as const,
      pairingUrl: "orca://pair?code=fixture",
      webClientUrl: "https://orca.mso.example.com/web-index.html",
      runtimeId: "rt_fixture",
      serverPid: 4242,
      startTicks: "99887766",
      listenerInode: "12345",
      boundEndpoint: "ws://127.0.0.1:6769",
      advertisedEndpoint: "wss://orca.mso.example.com",
    };
    const deps = { getOrcaReadiness: async () => ready };

    const decision = await socketPolicy(valid, deps);
    expect(decision).not.toBeNull();
    expect(JSON.parse(decision!.identity!)).toMatchObject({ device: id, runtimeId: "rt_fixture" });
    expect(decision?.target).toContain("orca-client=web");
    expect(decision?.headers.cookie).toBeUndefined();
    expect(decision?.headers.authorization).toBeUndefined();

    // Absent Origin, sibling Origin, wrong scheme (wss://) -> denied
    expect(await socketPolicy(orcaWs({}))).toBeNull();
    expect(await socketPolicy(orcaWs({ origin: "https://hermes.mso.example.com" }))).toBeNull();
    expect(await socketPolicy(orcaWs({ origin: "wss://orca.mso.example.com" }))).toBeNull();

    // Operator role -> denied for terminal-capable Orca
    expect(await socketPolicy(orcaWs({ origin: "https://orca.mso.example.com", cookie: `__Host-mso-managed-app=${opCookie}` }), deps)).toBeNull();

    // Viewer role -> denied
    await devices.setDeviceRole(id, "viewer");
    expect(await socketPolicy(valid, deps)).toBeNull();

    // Revoked / invalidated session -> denied even with valid-looking cookie
    await devices.setDeviceRole(id, "owner");
    await devices.invalidateDeviceSessions(id);
    expect(await socketPolicy(valid, deps)).toBeNull();

    // Generic non-Orca clients (e.g. hermes) do NOT require Origin header, still enforce owner
    const freshId = "e".repeat(32);
    await devices.approveDevice(freshId, "owner", "owner");
    const freshHermesCookie = makeCookie("hermes", freshId, Date.now(), await devices.currentSessionPolicy("host"));
    const freshHermesNoOrigin = new NextRequest("https://hermes.mso.example.com/socket", {
      headers: { host: "hermes.mso.example.com", upgrade: "websocket", connection: "Upgrade", cookie: `__Host-mso-managed-app=${freshHermesCookie}` },
    });
    const hermesDecision = await socketPolicy(freshHermesNoOrigin);
    expect(hermesDecision).not.toBeNull();
    expect(hermesDecision?.identity).toBe(freshId);
    await devices.setDeviceRole(freshId, "operator");
    expect(await socketPolicy(freshHermesNoOrigin)).toBeNull();
  });
});
