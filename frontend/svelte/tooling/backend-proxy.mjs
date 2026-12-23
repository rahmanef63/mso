// Development/preview only. Mirrors the cockpit allowlist in
// rust-shell/crates/mso-shell-core/src/proxy.rs (exact paths plus path families) and the
// same CSRF depth-2 rule. scripts/check-proxy-parity.mjs fails if the two disagree.
// No public server or production trust policy is changed.

// Keys ending in "/" are path families: they match every child route, e.g.
// "/api/v1/features/" covers /api/v1/features/[id]/asset/[...path]. They are mirrored
// one for one by `prefix: true` entries in rust-shell proxy.rs and enforced by
// scripts/check-proxy-parity.mjs.
const ROUTES = {
  "/api/auth/me": ["GET"],
  "/api/auth/login": ["POST"],
  "/api/auth/logout": ["POST"],
  "/api/auth/devices": ["GET", "POST"],
  "/api/auth/account": ["GET", "POST"],
  "/api/auth/account/icon": ["GET", "POST"],
  "/api/auth/password": ["POST"],
  "/api/assistant": ["POST"],
  "/api/changelog": ["GET"],
  "/api/config": ["GET", "POST", "DELETE"],
  "/api/health": ["GET"],
  "/api/memory": ["GET", "POST", "DELETE"],
  "/api/models": ["GET"],
  "/api/prefs": ["GET", "POST"],
  "/api/skills": ["GET"],
  "/api/status": ["GET"],
  "/api/threads": ["GET", "POST", "PATCH", "DELETE"],
  // Browser consent page for MCP OAuth. Not under /api/, but the dev server has to
  // forward it too or the approve form cannot reach the backend.
  "/oauth/authorize": ["GET", "POST"],
  "/api/oauth/": ["POST"],
  "/api/v1/a2a": ["GET", "POST"],
  "/api/v1/agent-groups": ["GET", "POST"],
  "/api/v1/agent-profiles": ["GET", "POST"],
  "/api/v1/agent-sessions": ["GET", "POST"],
  "/api/v1/agent-vault": ["GET", "POST"],
  "/api/v1/local-agents": ["GET", "POST"],
  "/api/v1/app-catalog": ["GET"],
  "/api/v1/artcraft/preview": ["GET"],
  "/api/v1/artcraft/preview/artifact": ["GET"],
  "/api/v1/artcraft/jobs/": ["GET", "DELETE"],
  "/api/v1/camoufox/service": ["GET", "POST"],
  "/api/v1/camoufox/session": ["GET", "POST", "DELETE"],
  "/api/v1/channels": ["GET", "POST"],
  "/api/v1/desktop/containers": ["GET", "POST"],
  "/api/v1/desktop/lifecycle": ["POST"],
  "/api/v1/desktop/screenshot": ["GET"],
  "/api/v1/features": ["GET"],
  // Family: /api/v1/features/[id]/asset/[...path].
  "/api/v1/features/": ["GET"],
  "/api/v1/infra/providers": ["GET", "POST", "DELETE"],
  "/api/v1/integrations": ["GET", "POST"],
  "/api/v1/managed-apps": ["GET"],
  // Family: /api/v1/managed-apps/[id] plus its preflight/jobs/logs/backups/
  // update/install/proxy/session children. The managed-app data-plane proxy owns the
  // full method set, so the family allowance covers what that route exports.
  "/api/v1/managed-apps/": ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"],
  "/api/v1/managed-apps/probe": ["POST"],
  "/api/v1/memory-graph": ["GET"],
  "/api/v1/organization": ["GET", "POST"],
  "/api/v1/project-mcp": ["POST"],
  "/api/v1/shell-apps": ["GET", "POST"],
  // Family: /api/v1/shell-apps/[id]/{domain,session}.
  "/api/v1/shell-apps/": ["GET", "POST"],
  "/api/v1/stock/search": ["GET"],
  "/api/v1/workflows": ["GET", "POST"],
  "/api/v1/sys/ai-usage": ["GET"],
  "/api/v1/sys/audit": ["GET"],
  "/api/v1/sys/stats": ["GET"],
  "/api/v1/sys/processes": ["GET"],
  "/api/v1/sys/services": ["GET", "POST"],
  "/api/v1/sys/services/logs": ["GET"],
  "/api/v1/sys/packages": ["GET"],
  "/api/v1/sys/update": ["GET", "POST"],
  "/api/v1/fs/copy": ["POST"],
  "/api/v1/fs/list": ["GET"],
  "/api/v1/fs/move": ["POST"],
  "/api/v1/fs/raw": ["GET"],
  "/api/v1/fs/read": ["GET"],
  "/api/v1/fs/search": ["GET"],
  "/api/v1/fs/upload": ["POST"],
  "/api/v1/fs/usage": ["GET"],
  "/api/v1/fs/write": ["POST"],
  "/api/v1/fs/mkdir": ["POST"],
  "/api/v1/fs/delete": ["DELETE"],
  "/api/v1/fs/zip": ["GET"],
  "/api/v1/term/open": ["POST"],
  "/api/v1/term/stream": ["GET"],
  "/api/v1/term/input": ["POST"],
  "/api/v1/term/resize": ["POST"],
  "/api/v1/term/close": ["POST"],
  "/api/integrations/setup": ["POST", "OPTIONS"],
  "/api/mcp/activity": ["GET"],
  "/api/mcp/tokens": ["GET", "POST", "DELETE"],
  "/api/models/discover": ["POST"],
  "/api/models/providers": ["GET"],
  "/api/models/test": ["POST"],
  "/api/v1/agent-profiles/browser": ["GET", "POST"],
  "/api/v1/agent-profiles/run": ["POST"],
  "/api/v1/agent-tools": ["GET", "POST"],
  "/api/v1/alfa/cockpit": ["GET"],
  "/api/v1/federation/status": ["GET"],
  "/api/v1/infra/cloudflare/zones": ["GET"],
  "/api/v1/infra/dokploy/projects": ["GET"],
  "/api/v1/infra/providers/doctor": ["POST"],
  "/api/v1/infra/setup": ["POST"],
  "/api/v1/integrations/composio/session": ["GET", "POST"],
  "/api/v1/integrations/transfer": ["GET", "POST"],
  "/api/v1/managed-apps/discover": ["GET"],
  "/api/v1/managed-apps/tunnels": ["GET", "POST"],
  "/api/v1/skill-market": ["GET", "POST"],
  "/api/v1/sys/cleanup": ["GET", "POST"],
  "/api/v1/sys/memory-backup": ["GET", "POST"],
  "/api/v1/sys/update/automation": ["GET", "POST"],
  "/api/v1/apps": ["GET"],
  "/api/v1/flows": ["GET", "POST"],
  "/api/v1/jev": ["GET", "POST"],
  "/api/v1/projects/candidates": ["GET"],
  "/api/v1/sys/slice-resources": ["GET"],
  "/api/v1/workflow-embeds": ["GET", "POST"],
  "/api/integrations/google/callback": ["GET"],
  "/api/integrations/google/start": ["POST"],
  "/api/integrations/mcp/callback": ["GET"],
  "/api/integrations/mcp/client-metadata": ["GET"],
  "/api/integrations/mcp/start": ["POST"],
  "/api/sw": ["GET", "HEAD"],
  // Inbound callbacks. Longer than "/api/v1/channels" and "/api/v1/workflows",
  // so the exact collection routes keep their own method sets.
  "/api/v1/channels/discord/": ["POST"],
  "/api/v1/channels/telegram/": ["POST"],
  "/api/v1/workflows/webhook/": ["GET", "POST", "PUT", "PATCH", "DELETE"],
  "/api/v1/temp-share/": ["GET", "HEAD"],
};

function skipsBrowserCsrf(url) {
  const path = String(url ?? "").split("?")[0];
  return path.startsWith("/api/v1/workflows/webhook/")
    || path.startsWith("/api/v1/channels/discord/")
    || path.startsWith("/api/v1/channels/telegram/");
}

function isCrossOriginMutation(request) {
  const method = request.method ?? "GET";
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(method)) return false;
  const site = request.headers["sec-fetch-site"];
  if (typeof site === "string" && site.trim()) {
    const normalized = site.trim().toLowerCase();
    return normalized !== "same-origin" && normalized !== "none";
  }
  const origin = request.headers.origin;
  if (typeof origin === "string" && origin.trim()) {
    const expected = request.headers["x-forwarded-host"] || request.headers.host;
    try {
      return !expected || new URL(origin).host.toLowerCase() !== String(expected).toLowerCase();
    } catch {
      return true;
    }
  }
  const cookie = String(request.headers.cookie ?? "");
  return !/(?:^|;\s*)session=[^;]+/.test(cookie);
}

// Vite's proxy takes the FIRST pattern that matches, so the table order decides which
// policy wins. Exact paths must beat the families they sit inside, and a longer family
// must beat a shorter one: "/api/v1/managed-apps/discover" is not the [id] family.
function orderedRoutes() {
  // Exact paths first, then families, longest first so a child family beats its parent.
  const exactFirst = ([path]) => (path.endsWith("/") ? 1 : 0);
  return Object.entries(ROUTES)
    .sort((a, b) => exactFirst(a) - exactFirst(b) || b[0].length - a[0].length)
    .map(([path, methods]) => [path, methods]);
}

export function localReadProxy(value) {
  if (!value) return undefined;
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol)
      || !["127.0.0.1", "[::1]", "localhost"].includes(url.hostname)
      || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("MSO_SVELTE_API_ORIGIN must be a loopback HTTP(S) origin without credentials or a path");
  }
  return Object.fromEntries(orderedRoutes().map(([path, methods]) => [
    // Only a single job ID is part of the viewer contract.
    path === "/api/v1/artcraft/jobs/" ? `^${path}[^/?]+(?:\\?|$)` :
    path.endsWith("/") ? `^${path}` : `^${path}(?:\\?|$)`,
    {
      target: url.origin,
      changeOrigin: false,
      bypass(request, response) {
        if (!methods.includes(request.method)) {
          response.writeHead(405, { Allow: methods.join(", "), "Cache-Control": "no-store" });
          response.end();
          return false;
        }
        if (isCrossOriginMutation(request) && !skipsBrowserCsrf(request.url)) {
          response.writeHead(403, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          response.end(JSON.stringify({ error: "cross_origin_blocked" }));
          return false;
        }
      },
    },
  ]));
}
