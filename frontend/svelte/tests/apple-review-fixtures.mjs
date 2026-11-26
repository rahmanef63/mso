// Synthetic fixture backend for the Apple review acceptance harness.
// Mirrors the API surface of tests/_os-matrix-servers.mjs createFixtureBackend but serves
// a long directory listing so list scrolling / dock obstruction can be measured.
// Synthetic data only: no host paths, no credentials, no user data.
import { createServer } from "node:http";

const ROOT = "/home/demo";
const FOLDER = "/home/demo/projects";

function normalize(raw) {
  const trimmed = (raw || "~").trim();
  if (!trimmed || trimmed === "~" || trimmed === "." || trimmed === ROOT) return ROOT;
  if (trimmed.startsWith("~/")) return `${ROOT}/${trimmed.slice(2).replace(/^\/+/, "")}`.replace(/\/+$/, "");
  return trimmed.replace(/\/+$/, "") || "/";
}

function readBody(req) {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (chunk) => { raw += chunk; });
    req.on("end", () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch { resolve({}); }
    });
  });
}

export function createReviewBackend({ entryCount = 42, role = "viewer" } = {}) {
  const files = new Map();
  const entries = [{ name: "projects", kind: "dir", size: 4096, mtime: 1_700_000_100 }];
  for (let i = 1; i < entryCount; i += 1) {
    const name = `note-${String(i).padStart(2, "0")}.txt`;
    entries.push({ name, kind: "file", size: 64, mtime: 1_700_000_000 + i * 60 });
    files.set(`${ROOT}/${name}`, `synthetic fixture content for ${name}\n`);
  }
  const folderEntries = [
    { name: "app.ts", kind: "file", size: 48, mtime: 1_700_000_500 },
    { name: "readme.md", kind: "file", size: 32, mtime: 1_700_000_400 },
  ];
  for (const entry of folderEntries) files.set(`${FOLDER}/${entry.name}`, `synthetic fixture content for ${entry.name}\n`);

  const state = {
    role,
    theme: "system",
    prefs: { tweaks: {}, quicklinks: [], updates: { auto: true, channel: "stable" }, updatedAt: 1_700_000_000_000 },
  };

  const sessions = {
    viewer: { authenticated: true, deviceId: "review-viewer-0001", deviceLabel: "Review Viewer", role: "viewer" },
    owner: { authenticated: true, deviceId: "review-owner-0001", deviceLabel: "Review Owner", role: "owner" },
  };

  function listDir(rawPath) {
    const p = normalize(rawPath);
    if (p === ROOT) return { path: ROOT, parent: "/home", entries };
    if (p === FOLDER) return { path: FOLDER, parent: ROOT, entries: folderEntries };
    if (p === "/home") return { path: "/home", parent: null, entries: [{ name: "demo", kind: "dir", size: 4096 }] };
    return null;
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");

    if (url.pathname === "/api/auth/me") { res.end(JSON.stringify(sessions[state.role])); return; }
    if (url.pathname === "/api/auth/devices") {
      res.statusCode = state.role === "owner" ? 200 : 403;
      res.end(JSON.stringify(state.role === "owner" ? { approved: {}, pending: {} } : { error: "forbidden" }));
      return;
    }
    if (url.pathname === "/api/auth/account") {
      res.end(JSON.stringify({ authenticated: true, role: state.role, deviceLabel: sessions[state.role].deviceLabel, passwordConfigured: true }));
      return;
    }
    if (url.pathname === "/api/prefs" && req.method === "GET") { res.end(JSON.stringify(state.prefs)); return; }
    if (url.pathname === "/api/prefs" && req.method === "POST") { await readBody(req); res.end(JSON.stringify({ ok: true })); return; }
    if (url.pathname === "/api/v1/sys/stats") {
      res.end(JSON.stringify({
        cpu: { pct: 18.4, cores: 8 },
        mem: { used: 2 * 1024 ** 3, total: 16 * 1024 ** 3 },
        disk: { used: 32 * 1024 ** 3, total: 128 * 1024 ** 3 },
        uptime: 7_320_000,
      }));
      return;
    }
    if (url.pathname === "/api/v1/sys/update") {
      res.end(JSON.stringify({ current: "0.1.0", latest: "0.1.0", upToDate: true, channel: "stable" }));
      return;
    }
    if (url.pathname === "/api/v1/sys/audit") { res.end(JSON.stringify({ entries: [] })); return; }
    if (url.pathname === "/api/v1/workflows") {
      res.end(JSON.stringify(url.searchParams.get("runs") === "1" ? { runs: [], total: 0 } : { graphs: [] }));
      return;
    }
    if (url.pathname === "/api/v1/fs/list") {
      const listing = listDir(url.searchParams.get("path") ?? "~");
      if (!listing) { res.statusCode = 404; res.end(JSON.stringify({ error: "not_found" })); return; }
      res.end(JSON.stringify(listing));
      return;
    }
    if (url.pathname === "/api/v1/fs/read") {
      const p = normalize(url.searchParams.get("path") ?? "");
      if (!files.has(p)) { res.statusCode = 404; res.end(JSON.stringify({ error: "not_found" })); return; }
      res.end(JSON.stringify(files.get(p)));
      return;
    }
    if (url.pathname === "/api/v1/fs/search") { res.end(JSON.stringify([])); return; }
    res.statusCode = 404;
    res.end(JSON.stringify({ error: "not_found" }));
  });

  return { server, state };
}
