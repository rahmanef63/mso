// Cockpit sessions are always host-only. Over Secure/HTTPS contexts the cookie
// uses the `__Host-` prefix so sibling subdomains or plain HTTP origins cannot
// overwrite it. Plain HTTP loopback dev/e2e falls back to `session` because
// browsers reject `__Host-` cookies without `Secure`.
// The legacy Domain is retained only for logout cleanup; policy scope changes
// invalidate previously widened tokens.

export const HOST_SESSION_COOKIE = "__Host-session";
export const LEGACY_SESSION_COOKIE = "session";
export const SESSION_COOKIE_NAMES = [HOST_SESSION_COOKIE, LEGACY_SESSION_COOKIE] as const;

/** One DNS label: 1-63 chars, alphanumeric, inner hyphens allowed. */
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

// A malformed value must fail closed to host-only rather than reach the header:
// junk in Domain either forges extra attributes (`; Path=/` smuggled in) or, far
// more likely, makes the browser drop the whole Set-Cookie — login would answer
// 200 with no session and no error, an unexplainable login loop. Single-label
// values ("localhost", "com") are refused too: we have no Public Suffix List
// here, and a public suffix in Domain is rejected by browsers anyway.
function isCookieDomain(value: string): boolean {
  if (!value || value.length > 253) return false;
  if (/^[0-9.]+$/.test(value)) return false; // IPv4 — Domain is invalid for IPs
  const labels = value.split(".");
  return labels.length >= 2 && labels.every((label) => LABEL.test(label));
}

/** RFC 6265 §5.1.3 domain-match, minus the IP case (refused above). */
function domainMatches(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

/** The host the browser addressed, normalised: no port, no trailing dot. */
function requestHostname(req: Request): string {
  // Host first, X-Forwarded-Host second — the latter is client-settable, and it
  // is only consulted to DECIDE whether to widen. Spoofing it can at worst make
  // the spoofer's own cookie host-only or unusable; it cannot widen the domain
  // beyond the validated env value.
  const raw = req.headers.get("host") ?? req.headers.get("x-forwarded-host") ?? "";
  const first = raw.split(",")[0].trim().toLowerCase();
  if (first.startsWith("[")) {
    const end = first.indexOf("]");
    return end > 0 ? first.slice(0, end + 1) : first;
  }
  return first.split(":")[0].replace(/\.$/, "");
}

/** Stable signature scope for every browser session minted under this config.
 * Changing the cookie Domain invalidates existing signed sessions, including a
 * broader Domain cookie the browser may retain until its original expiry. */
export function configuredSessionCookieScope(): string {
  return "host";
}

// Retained only to clear cookies issued before host-only authorization.
function legacySessionCookieScope(): string {
  const raw = process.env.OS_SESSION_COOKIE_DOMAIN?.trim().toLowerCase() ?? "";
  const domain = raw.startsWith(".") ? raw.slice(1) : raw;
  return isCookieDomain(domain) ? `domain:${domain}` : "host";
}

/** The validated Domain for this request, or undefined for host-only. */
export function sessionCookieDomain(req: Request): string | undefined {
  const scope = legacySessionCookieScope();
  if (!scope.startsWith("domain:")) return undefined;
  const domain = scope.slice("domain:".length);
  const host = requestHostname(req);
  return host && domainMatches(host, domain) ? domain : undefined;
}

/**
 * True when the browser reached MSO over a Secure/HTTPS context.
 * Behind TLS-terminating reverse proxies/tunnels the internal hop is plain HTTP
 * with a non-loopback Host header; direct local dev/e2e hits loopback HTTP.
 */
export function isSecureRequest(req: Request): boolean {
  let urlProto = "";
  let urlHost = "";
  try {
    const parsed = new URL(req.url);
    urlProto = parsed.protocol;
    urlHost = parsed.hostname.toLowerCase();
  } catch {
    /* ignore malformed url */
  }
  if (urlProto === "https:") return true;
  const forwardedProto = req.headers.get("x-forwarded-proto")?.split(",")[0].trim().toLowerCase();
  if (forwardedProto === "https") return true;
  if (forwardedProto === "http") return false;
  const host = requestHostname(req) || urlHost;
  if (host && LOOPBACK_HOSTS.has(host)) return false;
  const publicOrigin = process.env.OS_PUBLIC_ORIGIN?.trim().toLowerCase() ?? "";
  if (publicOrigin.startsWith("https://")) return true;
  return Boolean(host && !LOOPBACK_HOSTS.has(host));
}

/** Session cookie name for this request (`__Host-session` when Secure, `session` on plain HTTP loopback). */
export function sessionCookieName(req: Request): string {
  return isSecureRequest(req) ? HOST_SESSION_COOKIE : LEGACY_SESSION_COOKIE;
}

export type SessionCookieAttrs = {
  httpOnly: true;
  secure: boolean;
  sameSite: "strict";
  path: "/";
  maxAge: number;
  domain?: string;
};

/** Attributes for both writing (maxAge = lifetime) and clearing (maxAge = 0). */
export function sessionCookieAttrs(req: Request, maxAge: number): SessionCookieAttrs {
  const domain = maxAge === 0 ? sessionCookieDomain(req) : undefined;
  return {
    httpOnly: true,
    secure: isSecureRequest(req),
    sameSite: "strict",
    path: "/",
    maxAge,
    ...(domain ? { domain } : {}),
  };
}

/**
 * A host-only clear header for logout. A host-only cookie and a Domain cookie
 * of the same name are DISTINCT jar entries (RFC 6265 §5.3 keys on name +
 * domain + host-only-flag + path), so clearing with Domain misses every session
 * issued before the domain was configured. Handed back as a raw header because
 * ResponseCookies is keyed by name alone: a second `.set()` replaces the
 * first instead of emitting a second Set-Cookie.
 */
export function hostOnlyClearHeader(name: string, secure = true): string {
  const mustBeSecure = name.startsWith("__Host-") || secure;
  return `${name}=; Path=/; Max-Age=0; HttpOnly${mustBeSecure ? "; Secure" : ""}; SameSite=Strict`;
}

/** Clear headers for logout: always clears `__Host-session`, host-only `session`, and any legacy Domain `session`. */
export function sessionClearHeaders(req: Request): string[] {
  const secure = isSecureRequest(req);
  const headers = [
    hostOnlyClearHeader(HOST_SESSION_COOKIE, true),
    hostOnlyClearHeader(LEGACY_SESSION_COOKIE, secure),
  ];
  const domain = sessionCookieDomain(req);
  if (domain) {
    headers.push(`${LEGACY_SESSION_COOKIE}=; Path=/; Max-Age=0; Domain=${domain}; HttpOnly; Secure; SameSite=Strict`);
  }
  return headers;
}
