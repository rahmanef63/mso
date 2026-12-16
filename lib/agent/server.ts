// SERVER-ONLY. Session + live device-role gate for /api/v1 routes. Host fs/exec/sys
// are handled locally in @/lib/host (mso runs on the host).
import { requireSession } from "@/lib/auth/require-session";
import type { DeviceRole } from "@/lib/auth/roles";
import { IS_DEMO } from "@/lib/demo";
import { isManagedAppId, managedAppMinRole } from "@/lib/managed-apps/catalog";

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const VIEWER_READ_PATHS = new Set([
  "/api/v1/apps",
  "/api/v1/sys/stats",
  "/api/v1/sys/processes",
]);
const VIEWER_READ_PREFIXES = [
  "/api/v1/fs/",
  "/api/v1/stock/",
  "/api/v1/temp-share/",
];
const OWNER_PREFIXES = [
  "/api/v1/exec/",
  "/api/v1/editor/",
  "/api/v1/term/",
  "/api/v1/sys/ai-usage",
  "/api/v1/sys/audit",
  "/api/v1/sys/cleanup",
  "/api/v1/sys/update",
];

/**
 * Default-deny policy for the host API.
 *
 * - Viewer reads are explicit. A newly-added GET cannot silently expose host data.
 * - Every unclassified route requires owner. A new POST cannot become an operator
 *   action just because its author forgot to add a policy row.
 * - Operator exceptions are narrow product surfaces with their own allowlists or
 *   bounded lifecycle contracts.
 */
export function requiredRoleForRequest(req?: Request): DeviceRole {
  if (!req) return "viewer";
  let pathname = "";
  try { pathname = new URL(req.url).pathname; } catch { return "owner"; }
  const method = req.method.toUpperCase();

  if (pathname === "/api/v1/sys/services/logs") return "operator";
  if (pathname === "/api/v1/sys/services") return READ_METHODS.has(method) ? "viewer" : "operator";
  if (pathname === "/api/v1/sys/packages") return "viewer";

  if (pathname.startsWith("/api/v1/camoufox/")) return "operator";
  // Bot desktops: a screenshot shows another app's live screen and a lifecycle verb
  // stops its box, so this whole family sits at the operator boundary with no
  // viewer read. Nothing here accepts a command; the verbs are fixed in
  // lib/desktop/observer.ts.
  if (pathname.startsWith("/api/v1/desktop/")) return "operator";
  if (pathname.startsWith("/api/v1/managed-apps/")) {
    if (pathname.includes("/install") || pathname.includes("/update")) return "owner";
    // A job may be an install/update/rollback/uninstall started by Owner. Reading
    // its progress is operational; terminating it changes an Owner-authorized flow.
    if (method === "DELETE" && /\/jobs\/[a-f0-9]{24}$/.test(pathname)) return "owner";
    // Dashboard session tickets and proxied UI/socket routes inherit the app's minRole
    // (defaulting to owner for terminal-capable apps like t3, hermes, orca, openclaw)
    // so an Operator cannot bypass Owner-only exec/term boundaries through an app UI.
    const dashboardMatch = /^\/api\/v1\/managed-apps\/([^/]+)\/(?:session|proxy)(?:\/|$)/.exec(pathname);
    if (dashboardMatch) {
      const appId = dashboardMatch[1];
      return isManagedAppId(appId) ? managedAppMinRole(appId) : "owner";
    }
    return "operator";
  }
  if (pathname === "/api/v1/managed-apps") return "operator";

  if (pathname === "/api/v1/artcraft" || pathname.startsWith("/api/v1/artcraft/")) {
    if (pathname === "/api/v1/artcraft/install") return "owner";
    if (pathname === "/api/v1/artcraft/preview") {
      try {
        const generate = new URL(req.url).searchParams.get("generate");
        if (generate === "1" || generate === "true") return "operator";
      } catch { return "owner"; }
      return READ_METHODS.has(method) ? "viewer" : "operator";
    }
    if (pathname === "/api/v1/artcraft/jobs" || /^\/api\/v1\/artcraft\/jobs\/[a-zA-Z0-9_-]+$/.test(pathname)) {
      return READ_METHODS.has(method) ? "viewer" : "operator";
    }
    if (
      READ_METHODS.has(method) &&
      (pathname === "/api/v1/artcraft" ||
        pathname === "/api/v1/artcraft/capabilities" ||
        pathname === "/api/v1/artcraft/preview/artifact")
    ) {
      return "viewer";
    }
    return "owner";
  }

  if (OWNER_PREFIXES.some((prefix) => pathname.startsWith(prefix))) return "owner";
  if (READ_METHODS.has(method) && (
    VIEWER_READ_PATHS.has(pathname) || VIEWER_READ_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  )) return "viewer";
  return "owner";
}

// Cookie-only auth. An explicit role is allowed for unusual callers; ordinary
// /api/v1 routes rely on the policy above so new mutations fail closed.
export async function verifyAuth(req?: Request, minimumRole?: DeviceRole): Promise<boolean> {
  if (IS_DEMO) return false;
  return requireSession(minimumRole ?? requiredRoleForRequest(req));
}
