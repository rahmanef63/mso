import { afterAll, expect, it, vi } from "vitest";

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MsoRequest } from "@/lib/http/mso-fetch";
import { CAMOUFOX_VIEWER_COOKIE, createCamoufoxViewerCookie } from "@/lib/camoufox/viewer-auth";

const root = await mkdtemp(path.join(os.tmpdir(), "mso-socket-policy-"));
process.env.OS_DEVICE_STORE = path.join(root, "devices.json");
process.env.OS_SESSION_SECRET = "s".repeat(32);
process.env.NEXT_PUBLIC_MANAGED_APP_HOST_TEMPLATE = "{id}.mso.example.com";
process.env.CAMOUFOX_VIEWER_ORIGIN = "https://viewer.example.net";
process.env.OS_PUBLIC_ORIGIN = "https://mso.example.com";
const devices = await import("@/lib/auth/device-store");
const { socketPolicy } = await import("./socket-policy");
const { createManagedAppCookie } = await import("./session");
afterAll(async () => { for (const key of ["OS_DEVICE_STORE", "OS_SESSION_SECRET", "NEXT_PUBLIC_MANAGED_APP_HOST_TEMPLATE", "CAMOUFOX_VIEWER_ORIGIN", "OS_PUBLIC_ORIGIN"]) delete process.env[key]; await rm(root, { recursive: true, force: true }); });

it("enforces session generation and live role/revocation for managed and viewer sockets", async () => {
  const id = "a".repeat(32); await devices.approveDevice(id); await devices.approveDevice("b".repeat(32));
  const issued = Date.now(), policy = await devices.currentSessionPolicy("host");
  const signed = createManagedAppCookie("hermes", { device_id: id, issued_at: issued, expires_at: issued + 60_000, cookie_scope: policy.scope, cookie_epoch: policy.epoch }, process.env.OS_SESSION_SECRET!);
  const managed = new MsoRequest("https://hermes.mso.example.com/socket?ticket=upstream", { headers: { host: "hermes.mso.example.com", origin: "https://hermes.mso.example.com", upgrade: "websocket", connection: "Upgrade", cookie: `__Host-mso-managed-app=${signed}`, authorization: "must-not-reach-upstream" } });
  const viewer = new MsoRequest("https://viewer.example.net/_mso-camoufox/websockify", { headers: { host: "viewer.example.net", origin: "https://viewer.example.net", upgrade: "websocket", cookie: `${CAMOUFOX_VIEWER_COOKIE}=${createCamoufoxViewerCookie({device_id:id,issued_at:issued,expires_at:issued+60_000}, process.env.OS_SESSION_SECRET!, issued)}` } });
  const decision = await socketPolicy(managed);
  expect(decision?.identity).toBe(id); expect(decision?.headers.cookie).toBeUndefined(); expect(decision?.headers.authorization).toBeUndefined();
  expect(await socketPolicy(viewer)).not.toBeNull();
  await devices.invalidateDeviceSessions(id);
  expect(await socketPolicy(managed)).toBeNull(); expect(await socketPolicy(viewer)).toBeNull();
  await devices.setDeviceRole(id, "viewer"); expect(await socketPolicy(managed)).toBeNull();
  await devices.revokeDevice(id); expect(await socketPolicy(managed)).toBeNull();
});

it("denies operator role on terminal-capable managed-app sockets while permitting operator on n8n", async () => {
  const id = "d".repeat(32);
  await devices.approveDevice(id, "operator", "operator");
  const now = Date.now(), policy = await devices.currentSessionPolicy("host");
  const basePayload = { device_id: id, issued_at: now, expires_at: now + 60_000, cookie_scope: policy.scope, cookie_epoch: policy.epoch };
  for (const app of ["hermes", "t3", "openclaw"] as const) {
    const cookie = createManagedAppCookie(app, basePayload, process.env.OS_SESSION_SECRET!);
    const req = new MsoRequest(`https://${app}.mso.example.com/socket`, {
      headers: { host: `${app}.mso.example.com`, origin: `https://${app}.mso.example.com`, upgrade: "websocket", cookie: `__Host-mso-managed-app=${cookie}` },
    });
    expect(await socketPolicy(req), app).toBeNull();
  }
  const n8nCookie = createManagedAppCookie("n8n", basePayload, process.env.OS_SESSION_SECRET!);
  const n8nReq = new MsoRequest("https://n8n.mso.example.com/socket", {
    headers: { host: "n8n.mso.example.com", origin: "https://n8n.mso.example.com", upgrade: "websocket", cookie: `__Host-mso-managed-app=${n8nCookie}` },
  });
  expect((await socketPolicy(n8nReq))?.identity).toBe(id);
});

it("rejects managed-app and Camoufox WebSocket upgrades after their parent deadline", async () => {
  const id="c".repeat(32); await devices.approveDevice(id);
  const now=Date.now(), policy=await devices.currentSessionPolicy("host");
  const parent={device_id:id,issued_at:now,expires_at:now+45_000,cookie_scope:policy.scope,cookie_epoch:policy.epoch};
  const managedCookie=createManagedAppCookie("hermes",parent,process.env.OS_SESSION_SECRET!);
  const viewerCookie=createCamoufoxViewerCookie(parent,process.env.OS_SESSION_SECRET!);
  const managed=new MsoRequest("https://hermes.mso.example.com/socket",{headers:{host:"hermes.mso.example.com",origin:"https://hermes.mso.example.com",upgrade:"websocket",cookie:`__Host-mso-managed-app=${managedCookie}`}});
  const viewer=new MsoRequest("https://viewer.example.net/_mso-camoufox/websockify",{headers:{host:"viewer.example.net",origin:"https://viewer.example.net",upgrade:"websocket",cookie:`${CAMOUFOX_VIEWER_COOKIE}=${viewerCookie}`}});
  expect(await socketPolicy(managed)).not.toBeNull(); expect(await socketPolicy(viewer)).not.toBeNull();
  vi.useFakeTimers({toFake:["Date"]});
  try {
    vi.setSystemTime(now+45_001);
    expect(await socketPolicy(managed)).toBeNull(); expect(await socketPolicy(viewer)).toBeNull();
  } finally {vi.useRealTimers();}
});

it("requires exactly one managed session for socket upgrades", async () => {
  const id = "e".repeat(32);
  await devices.approveDevice(id, "fixture", "owner");
  const policy = await devices.currentSessionPolicy("host");
  const now = Date.now();
  const signed = createManagedAppCookie("t3", {
    device_id: id, issued_at: now, expires_at: now + 60_000, cookie_scope: policy.scope, cookie_epoch: policy.epoch,
  }, process.env.OS_SESSION_SECRET!);
  const host = "t3.mso.example.com";
  const request = (cookie: string) => new MsoRequest(`https://${host}/socket`, {
    headers: { host, origin: `https://${host}`, upgrade: "websocket", cookie },
  });
  const valid = `__Host-mso-managed-app=${signed}`;
  const invalid = "__Host-mso-managed-app=bad";
  expect((await socketPolicy(request(valid)))?.identity).toBe(id);
  for (const pair of [[valid, invalid], [invalid, valid], [valid, valid]]) {
    expect(await socketPolicy(request(pair.join("; ")))).toBeNull();
  }
});
