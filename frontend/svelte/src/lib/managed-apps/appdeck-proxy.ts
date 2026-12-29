// The embedded (proxied) dashboard frame. MSO serves each managed app on its OWN
// host (`{id}.<site>`), root-mounted into that app's proxy route, and the session
// route hands out a short-lived ticket. The frame is built here so the URL rules
// are testable without a DOM:
//
//  - https only, no credentials, and an exact origin: the frame may not be pointed
//    at any other host than the one the route named;
//  - never the cockpit origin, which is the same-origin hole the split host exists
//    to remove (upstream JS would reach window.top and /api/v1/exec);
//  - the ticket rides the fragment, where the app host's bootstrap script reads it
//    and immediately strips it from history.
//
// Only Orca and T3 may frame a different DOCUMENT than the origin root: their app
// hosts serve a pairing page, and the route builds its canonical URL. Any other
// app that names one is refused instead of navigated to.
import { ApiError } from "./managed-apps-api.ts";
import { detectShellBridge, resolveApiUrl, type ShellBridge } from "../shell-bridge.ts";

export type ProxyFrame = { origin: string; url: string };

const TICKET = /^[A-Za-z0-9._-]{20,4096}$/;

const rec = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** The one path a non-root framed document may take, per app. */
const PAIRING_DOCUMENT: Record<string, { path: string; hashPrefix: string }> = {
  orca: { path: "/web-index.html", hashPrefix: "#pairing=" },
  t3: { path: "/pair", hashPrefix: "#token=" },
};

/** Add `app_ticket` to an existing fragment without dropping what is already there. */
export function frameUrlWithTicket(source: URL, ticket: string): string {
  const fragment = new URLSearchParams(source.hash.slice(1));
  fragment.set("app_ticket", ticket);
  const framed = new URL(source.href);
  // Only this non-secret launch marker reaches the server. It forces a clean
  // bootstrap even if an old app cookie exists. Pairing data stays in the hash.
  framed.searchParams.set("__mso_app_launch", "1");
  framed.hash = fragment.toString();
  return framed.toString();
}

/** `https://hermes.<site>/#app_ticket=<ticket>`, or the same for an app's pairing
 *  page. null when any half is not exactly what the app host expects. */
export function proxyFrameUrl(
  rawOrigin: unknown, rawTicket: unknown, cockpitOrigin?: string, appId?: string, rawClientUrl?: unknown,
): string | null {
  if (typeof rawOrigin !== "string" || typeof rawTicket !== "string" || !TICKET.test(rawTicket)) return null;
  let origin: URL;
  try {
    origin = new URL(rawOrigin);
  } catch {
    return null;
  }
  if (origin.protocol !== "https:" || origin.username || origin.password) return null;
  if (origin.pathname !== "/" || origin.search || origin.hash) return null;
  if (cockpitOrigin && origin.origin === cockpitOrigin) return null;

  let source = origin;
  if (rawClientUrl !== undefined && rawClientUrl !== null) {
    const rule = appId ? PAIRING_DOCUMENT[appId] : undefined;
    if (!rule || typeof rawClientUrl !== "string") return null;
    let candidate: URL;
    try {
      candidate = new URL(rawClientUrl);
    } catch {
      return null;
    }
    if (candidate.username || candidate.password || candidate.origin !== origin.origin || candidate.pathname !== rule.path || candidate.search) return null;
    if (!candidate.hash.startsWith(rule.hashPrefix) || candidate.hash.length === rule.hashPrefix.length) return null;
    source = candidate;
  }
  return frameUrlWithTicket(source, rawTicket);
}

/** Route body -> frame. A body naming any origin other than an isolated https app
 *  host is refused rather than navigated to. */
export function parseProxyFrame(value: unknown, cockpitOrigin?: string, appId?: string): ProxyFrame {
  if (!rec(value) || typeof value.origin !== "string") throw new ApiError("The MSO app authorization response is invalid.", 502);
  const url = proxyFrameUrl(value.origin, value.ticket, cockpitOrigin, appId, value.webClientUrl);
  if (!url) throw new ApiError("The MSO app authorization response is invalid.", 502);
  return { origin: new URL(value.origin).origin, url };
}

/** The cockpit origin as the browser sees it, used only when the caller named
 *  none: on an app host the frame is cross-origin, so this is a guard against the
 *  one origin that must never be framed rather than a same-origin requirement. */
function pageOrigin(scope: unknown = globalThis): string | undefined {
  if (scope === null || typeof scope !== "object") return undefined;
  const location = (scope as { location?: { origin?: unknown } }).location;
  return typeof location?.origin === "string" && location.origin.startsWith("https://") ? location.origin : undefined;
}

export async function requestProxyFrame(
  id: string, signal: AbortSignal, fetcher = fetch, bridge?: ShellBridge, cockpitOrigin?: string,
): Promise<ProxyFrame> {
  const settled = bridge ?? detectShellBridge();
  const cockpit = cockpitOrigin ?? pageOrigin();
  const response = await fetcher(resolveApiUrl(`/api/v1/managed-apps/${encodeURIComponent(id)}/session`, settled), {
    method: "GET", credentials: settled.apiBaseOrigin ? "include" : "same-origin", cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]), headers: { Accept: "application/json" },
  });
  if (response.status === 404) {
    throw new ApiError("This deployment does not serve app dashboards on their own host. Set the managed app host template to embed them.", 404);
  }
  if (response.status === 401 || response.status === 403) {
    throw new ApiError(response.status === 401
      ? "Your session is unavailable. Sign in again."
      : "This dashboard requires owner access.", response.status);
  }
  if (response.status === 503) {
    throw new ApiError("The app runtime is not ready on this host. Start it, then retry.", 503);
  }
  if (!response.ok) throw new ApiError(`The app authorization request failed (${response.status}).`, response.status);
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new ApiError("The MSO app authorization response is invalid.", 502);
  }
  return parseProxyFrame(body, cockpit, id);
}
