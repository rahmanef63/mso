// Request-side rules for scripts/server.mjs: which targets are valid, and how long a
// client may take to send its body.
import { isLargeBodyRoute } from "./server-body-policy.mjs";

const FORWARDED_PROTOCOLS = new Set(["http", "https"]);

/** Absolute URL for an origin-form target ("/path?query"), or null for anything else.
 *  Concatenating an unchecked target or scheme used to throw inside the dispatcher. */
export function requestUrl(incoming, canonicalHost, port) {
  const target = incoming.url ?? "/";
  if (!target.startsWith("/")) return null;
  const forwarded = String(incoming.headers["x-forwarded-proto"] ?? "").split(",")[0].trim().toLowerCase();
  const proto = FORWARDED_PROTOCOLS.has(forwarded) ? forwarded : "http";
  const url = `${proto}://${canonicalHost}:${port}${target}`;
  return URL.canParse(url) ? url : null;
}

/** Ordinary bodies get one total deadline. The large-body routes get an idle deadline
 *  instead: 200 MiB cannot arrive in 15 s, so a total limit cut off honest uploads.
 *  Time spent waiting for the handler to read (a paused stream) is not the client's. */
export function guardBodyTime(incoming, outgoing, timeouts, onTimeout) {
  const idleBased = isLargeBodyRoute(incoming.url);
  const limitMs = idleBased ? timeouts.bodyIdleTimeout : timeouts.requestTimeout;
  let timer;
  const clear = () => clearTimeout(timer);
  const arm = (ms, expire) => {
    clear();
    timer = setTimeout(expire, ms);
    timer.unref?.();
  };
  const expire = () => {
    if (incoming.complete || incoming.destroyed) return;
    if (incoming.isPaused()) arm(limitMs, expire);
    else onTimeout();
  };
  arm(limitMs, expire);
  if (idleBased) incoming.on("data", () => { if (!outgoing.writableEnded) arm(limitMs, expire); });
  incoming.once("end", clear);
  incoming.once("close", clear);
  // Answered before the body was read: drain the rest so keep-alive can reuse the
  // connection, but only for one ordinary deadline.
  outgoing.once("finish", () => {
    if (incoming.complete || incoming.destroyed) return clear();
    arm(timeouts.requestTimeout, () => incoming.destroy());
    incoming.resume();
  });
}
