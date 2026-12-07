// Shared synthetic owner fixture for the window shell browser suite.
//
// The backend answers only the routes the desktop shell and the six regression checks
// need. Every response is synthetic; no real session, filesystem or MCP state is touched.

import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { once } from "node:events";

const ownerSession = { authenticated: true, deviceId: "fixture-owner-0001", deviceLabel: "Owner fixture", role: "owner" };
const stats = { cpu: { pct: 12, cores: 4 }, mem: { used: 1, total: 2 }, disk: { used: 1, total: 2 }, uptime: 1 };
const devices = {
  pending: {},
  approved: { "fixture-owner-0001": { label: "Owner fixture", ip: "127.0.0.1", role: "owner", approvedAt: 1_700_000_000_000 } },
};
const filesListing = {
  path: "/home/fixture",
  parent: "/home",
  roots: [{ label: "Home", path: "/home/fixture" }],
  entries: [],
};

export async function freeLoopbackPort() {
  const probe = createNetServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

export function createFixtureBackend() {
  return createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", "no-store");
    if (url.pathname === "/api/auth/me") res.end(JSON.stringify(ownerSession));
    else if (url.pathname === "/api/auth/devices") res.end(JSON.stringify(devices));
    else if (url.pathname === "/api/v1/sys/stats") res.end(JSON.stringify(stats));
    else if (url.pathname === "/api/v1/fs/list") res.end(JSON.stringify(filesListing));
    else if (url.pathname === "/api/prefs") res.end(JSON.stringify({ tweaks: {}, quicklinks: [], updatedAt: Date.now() }));
    else if (url.pathname === "/api/mcp/tokens") res.end(JSON.stringify({ enabled: false, tokens: [] }));
    else if (url.pathname === "/api/mcp/activity") res.end(JSON.stringify({ entries: [] }));
    else { res.statusCode = 404; res.end("{}"); }
  });
}

export const seed = (page, { desktop = "macos" } = {}) => page.addInitScript((profile) => {
  localStorage.setItem("mso:onboarding:v1", "done");
  localStorage.setItem("sv:shell", JSON.stringify({ desktop: profile, mobile: "ios" }));
}, desktop);

export const WIDGET_STORAGE_KEY = "mso:desktop-widgets";
export const ICON_ORDER_STORAGE_KEY = "mso:desktop-icon-order";

export function parseWidgetOrder(raw) {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.filter((id) => typeof id === "string");
    if (parsed && Array.isArray(parsed.enabled)) return parsed.enabled.filter((id) => typeof id === "string");
  } catch {
    // A corrupt blob is the bug under test, not a parse crash in the test.
  }
  return null;
}

// The icon order storage shape is still being fixed in parallel, so accept a bare
// array or a small set of object wrappers, and accept string ids or {app} records.
export function parseIconOrder(raw) {
  if (!raw) return null;
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = raw.split(",").map((part) => part.trim()).filter(Boolean);
  }
  const list = Array.isArray(parsed)
    ? parsed
    : ["order", "icons", "apps", "enabled", "items"]
        .map((key) => (parsed && typeof parsed === "object" ? parsed[key] : undefined))
        .find((value) => Array.isArray(value));
  if (!Array.isArray(list)) return null;
  return list
    .map((entry) => {
      if (typeof entry === "string") return entry;
      if (entry && typeof entry === "object" && typeof entry.app === "string") return entry.app;
      return null;
    })
    .filter(Boolean);
}

export const readStorage = (page, key) => page.evaluate((storageKey) => localStorage.getItem(storageKey), key);

export function isTransparent(value) {
  const normalized = String(value ?? "").replace(/\s+/g, "").toLowerCase();
  return normalized === "transparent" || normalized === "rgba(0,0,0,0)" || normalized === "rgb(0,0,0,0)";
}

export function zeroPadding(styles) {
  return [styles.paddingTop, styles.paddingRight, styles.paddingBottom, styles.paddingLeft]
    .every((value) => value === "0px");
}

export function paddingLabel(styles) {
  return `${styles.paddingTop} ${styles.paddingRight} ${styles.paddingBottom} ${styles.paddingLeft}`;
}
