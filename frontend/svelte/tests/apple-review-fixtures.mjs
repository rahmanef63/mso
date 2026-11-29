// Deterministic Files fixture for the acceptance harness.
//
// The shared createFixtureBackend serves exactly 2 entries, so .files-body (which grows
// with content) measures 161px and fits the window by accident. That hides the real
// defect. This fixture answers /api/v1/fs/list for /home/demo with a configurable count so
// the harness can prove the body is unbounded, and delegates every other route to the
// shared backend.
import { createFixtureBackend } from "./_os-matrix-servers.mjs";

const ROOT = "/home/demo";

function normalize(raw) {
  const trimmed = (raw || "~").trim();
  if (!trimmed || trimmed === "~" || trimmed === "." || trimmed === ROOT) return ROOT;
  if (trimmed.startsWith("~/")) return `${ROOT}/${trimmed.slice(2).replace(/^\/+/, "")}`.replace(/\/+$/, "");
  return trimmed.replace(/\/+$/, "") || "/";
}

/**
 * Wraps the shared fixture backend so /home/demo lists `entryCount` synthetic entries.
 * Returns the same { server, state } shape; `server` is the shared http server plus a
 * route override installed in front of its handler.
 */
export function createFilesFixture(entryCount = 40) {
  const shared = createFixtureBackend();
  const names = [];
  for (let i = 0; i < entryCount; i += 1) {
    const isDir = i === 0;
    names.push(isDir ? "projects" : `note-${String(i).padStart(3, "0")}.txt`);
  }
  const entries = names.map((name, i) => ({
    name,
    kind: i === 0 ? "dir" : "file",
    size: i === 0 ? 4096 : 64,
    mtime: 1_700_000_000 + i * 60,
  }));

  const sharedHandler = shared.server.listeners("request")[0];
  shared.server.removeAllListeners("request");
  shared.server.on("request", (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname === "/api/v1/fs/list" && normalize(url.searchParams.get("path") ?? "~") === ROOT) {
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.end(JSON.stringify({ path: ROOT, parent: "/home", entries }));
      return;
    }
    sharedHandler(req, res);
  });

  return { server: shared.server, state: shared.state, entryNames: names, entryCount };
}

/**
 * `/sw.js` only exists in production: `scripts/server.mjs` rewrites it to the generated
 * `/api/sw` route, and `vite preview` has neither (the dev proxy allowlist does not cover
 * it). The failed registration logs a console error and fails every viewport for a reason
 * unrelated to the surface under test. Playwright route interception never sees the
 * registration fetch (the browser, not the page, requests the worker script), so neutralize
 * `register()` in an init script instead of weakening the error check.
 */
export async function stubServiceWorker(ctx) {
  await ctx.addInitScript(() => {
    if (navigator.serviceWorker?.register) {
      navigator.serviceWorker.register = () => Promise.resolve({ scope: "/" });
    }
  });
}

/**
 * Malformed preferences: the shared backend still answers /api/prefs with this payload so
 * the harness can assert the error surface instead of a silent empty pane.
 */
export function installMalformedPrefs(server) {
  const sharedHandler = server.listeners("request")[0];
  server.removeAllListeners("request");
  server.on("request", (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname === "/api/prefs" && req.method === "GET") {
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      // `updates` must be { auto: boolean, channel: "stable" | "main" }; a string fails
      // validatePrefs in src/lib/settings/prefs-api.ts and surfaces the error pane.
      res.end(JSON.stringify({ tweaks: {}, quicklinks: [], updates: "not-an-object", updatedAt: 1 }));
      return;
    }
    sharedHandler(req, res);
  });
}
