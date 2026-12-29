// The containment policy the managed-app proxy puts on the iframe, and the merge
// that keeps the upstream's own hardening instead of replacing it with ours.
// Rebuild the CSP from the bounded app policy and the upstream restrictions.
// Upstream restrictions on framing still apply, including when the only
// authorized way to use the app is in a separate browser tab.
// Server-only (pins injected shim by hash via node:crypto). proxy-headers.ts must not import it.

type Policy = Map<string, string[]>;

/** The one deployment fact the policy needs. The app is always root-mounted on its
 *  OWN host now — `prefixUrl` is that origin's root, the policy is origin-scoped, and
 *  nothing is injected into the document, so the upstream's own base-uri may win. */
export interface PolicyMount {
  /** The cockpit origin. Root-mounted, the frame is CROSS-origin, so
   *  frame-ancestors must name it or the browser refuses to display the dashboard.
   *  It is also the one external host never honoured out of an upstream policy: a
   *  compromised upstream granting itself `connect-src https://mso.example.com`
   *  would be calling the cockpit API from inside the frame. Missing ⇒ 'none',
   *  because a frame that will not display is a visible failure while a guessed
   *  framer is a silent invitation. */
  cockpitOrigin?: string | null;
  /** App ID for app-scoped capability adjustments (e.g. wasm-unsafe-eval for Orca). */
  appId?: string | null;
  frameOptions?: string | null;
}

// Restrict fetches to the isolated app origin, not the cockpit API. Fonts
// are CORS-anonymous. Script, style and worker exceptions are app-specific.
// Keep the WebSocket scheme explicit and service worker scripts blocked by
// the proxy. A hash pin may tighten our script list but no nonce can add a host.
// Who may frame us. The cockpit is a different origin now, so it has to be named —
// plus 'self', because an app page nested inside another app page needs EVERY
// ancestor allowed.
function frameAncestors(mount: PolicyMount): string[] {
  return mount.cockpitOrigin ? ["'self'", mount.cockpitOrigin] : ["'none'"];
}

// The ws:// twin of the prefix. CSP matches the SCHEME part literally, so an
// `https://host` source does NOT authorise `wss://host` — a dashboard driven by a
// gateway socket is blocked by a policy that already allows every HTTP call it
// makes to the very same host. This grants no new HOST, only the socket scheme on
// the one origin the frame is already confined to.
const socketOrigin = (url: string): string => url.replace(/^https:/i, "wss:").replace(/^http:/i, "ws:");

function ourPolicy(prefixUrl: string, mount: PolicyMount): Policy {
  const needsWasmAndWorkers = mount.appId === "orca" || mount.appId === "t3" || mount.appId === "n8n";
  return new Map([
    ["default-src", [prefixUrl]],
    ["script-src", needsWasmAndWorkers ? [prefixUrl, "'unsafe-inline'", "blob:", "'wasm-unsafe-eval'"] : [prefixUrl, "'unsafe-inline'", "blob:"]],
    ["style-src", [prefixUrl, "'unsafe-inline'"]],
    ["img-src", [prefixUrl, "data:", "blob:"]],
    ["font-src", [prefixUrl, "data:", "https:"]],
    ["media-src", [prefixUrl, "data:", "blob:"]],
    ["worker-src", needsWasmAndWorkers ? [prefixUrl, "blob:"] : ["blob:"]],
    ["connect-src", [prefixUrl, socketOrigin(prefixUrl), "data:", "blob:"]],
    ["frame-src", [prefixUrl]],
    ["form-action", [prefixUrl]],
    ["base-uri", [prefixUrl]],
    ["frame-ancestors", frameAncestors(mount)],
    ["object-src", ["'none'"]],
  ]);
}

// Preserve only already authorized exact parents. Unsupported patterns fail
// closed. A CSP frame-ancestors can override XFO in a browser, so cover both.
function restrictParents(mine: string[], parents?: string[]): string[] {
  if (!parents || parents.includes("*")) return mine;
  const kept = mine.filter((src) => parents.includes(src));
  return kept.length ? kept : ["'none'"];
}

// Fetch directives fall back to default-src when absent (CSP3 §6.1), so OpenClaw's
// `default-src 'self'` constrains our frame-src too. form-action/base-uri/
// frame-ancestors never fall back: an upstream that omits them constrains nothing.
const FALLS_BACK = new Set([
  "script-src", "style-src", "img-src", "font-src", "media-src",
  "connect-src", "worker-src", "frame-src", "object-src",
]);

// Where an upstream-declared external host is honoured rather than blocked: the
// upstream declares it because its own UI needs it (fonts.googleapis.com,
// api.openai.com, tweakcn.com). Bounded to https hosts that are not our own origin.
const HONOUR_EXTERNAL = new Set(["style-src", "font-src", "img-src", "media-src", "connect-src"]);
const PINNABLE = new Set(["script-src", "style-src"]);

const isPinned = (src: string) => /^'(?:sha(?:256|384|512)-|nonce-)/i.test(src);
const isNonce = (src: string) => /^'nonce-/i.test(src);
// Only a HASH may be copied out of the upstream policy. A nonce-source matches a
// script ELEMENT by its nonce attribute whatever its URL, so copying one would let
// the upstream load script from any origin inside the frame — the exact thing the
// path scoping exists to stop. A hash only matches content the upstream authored.
const isHash = (src: string) => /^'sha(?:256|384|512)-/i.test(src);
const isScheme = (src: string) => /^[a-z][a-z0-9+.\-]*:$/i.test(src);

// hostname, not host: `URL.host` carries the port, and cookies are port-agnostic,
// so `https://mso.example.com:8443` must still count as our own origin. Trailing
// dot is the same name to DNS.
const canonHost = (url: string): string | null => {
  try {
    return new URL(url).hostname.replace(/\.$/, "").toLowerCase();
  } catch {
    return null;
  }
};

const sameHost = (src: string, prefixUrl: string): boolean => {
  const host = canonHost(src);
  return host !== null && host === canonHost(prefixUrl);
};

function survives(src: string, theirs: string[], prefixUrl: string): boolean {
  if (src === "'none'") return true;
  const lower = theirs.map((token) => token.toLowerCase());
  if (isScheme(src)) return lower.includes(src.toLowerCase());
  if (src.startsWith("'")) {
    // A hash or nonce anywhere in the upstream list makes 'unsafe-inline' inert
    // (CSP2 §7.3.1), so it cannot be what keeps an inline script alive either.
    return lower.includes(src.toLowerCase()) && !theirs.some(isPinned);
  }
  // Our path-scoped source: only if the upstream permits same-origin loads at all.
  if (lower.includes("'self'")) return true;
  if (lower.includes(prefixUrl.slice(0, prefixUrl.indexOf(":") + 1).toLowerCase())) return true;
  return theirs.some((token) => sameHost(token, prefixUrl));
}

// An upstream can rewrite its own policy at will, so a honoured source is capped:
// https only, no wildcards, and NEVER our own origin — `connect-src
// https://mso.example.com` from a compromised upstream would hand its JS
// /api/v1/exec, which is the one thing the scoping exists to prevent. The cockpit
// is excluded separately because root-mounted it is no longer the same host as
// prefixUrl, so `sameHost` alone would let the upstream name it.
const honoured = (src: string, prefixUrl: string, cockpit?: string | null): boolean =>
  /^https:\/\/[^\s'"*]+$/i.test(src) &&
  !sameHost(src, prefixUrl) &&
  !(cockpit ? sameHost(src, cockpit) : false);

// Only the directives we emit are intersected — an upstream `script-src-elem` or
// `sandbox` is not carried over (our own default-src still bounds every fetch
// directive it could stand in for).
function intersect(name: string, mine: string[], up: Policy, prefixUrl: string, mount: PolicyMount): string[] {
  const theirs = up.get(name) ?? (FALLS_BACK.has(name) ? up.get("default-src") : undefined);
  // Absent, or `*`: the upstream constrains nothing here, so ours is the policy.
  if (!theirs || theirs.includes("*")) return mine;
  // A nonce policy is unintersectable: the nonce cannot be copied (see isHash) and
  // dropping it would leave 'none', killing the app's own scripts. Ours governs.
  if (PINNABLE.has(name) && theirs.some(isNonce)) return mine;
  const kept = mine.filter((src) => survives(src, theirs, prefixUrl));
  const added = theirs.filter(
    (src) =>
      (PINNABLE.has(name) && isHash(src)) ||
      (HONOUR_EXTERNAL.has(name) && honoured(src, prefixUrl, mount.cockpitOrigin)),
  );
  const merged = [...new Set([...kept, ...added])];
  return merged.length ? merged : ["'none'"];
}

// A comma in the header means several policies, every one of them enforced
// (CSP3 §8.1), so each is intersected in turn. Fragments that parse as junk carry
// directive names we never emit, so they drop out on their own.
function parsePolicies(raw: string): Policy[] {
  return raw.split(",").map((one) => {
    const policy: Policy = new Map();
    for (const part of one.split(";")) {
      const tokens = part.trim().split(/\s+/).filter(Boolean);
      const name = tokens.shift()?.toLowerCase();
      if (name && !policy.has(name)) policy.set(name, tokens);
    }
    return policy;
  });
}

export function contentSecurityPolicy(
  prefixUrl: string,
  upstream?: string | null,
  mount: PolicyMount = {},
): string {
  let policy = ourPolicy(prefixUrl, mount);
  if (mount.frameOptions != null) {
    const allowed = mount.frameOptions.trim().toUpperCase() === "SAMEORIGIN" ? ["'self'"] : [];
    policy.set("frame-ancestors", restrictParents(frameAncestors(mount), allowed));
  }
  for (const theirs of upstream ? parsePolicies(upstream) : []) {
    policy = new Map(
      [...policy].map(([name, sources]) => [
        name,
        name === "frame-ancestors"
          ? restrictParents(sources, theirs.get(name))
          : intersect(name, sources, theirs, prefixUrl, mount),
      ]),
    );
  }
  return [...policy].map(([name, sources]) => [name, ...sources].join(" ")).join("; ");
}
