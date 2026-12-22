// Writes a Web Fetch Response onto a node:http response.
import { applyBaselineSecurityHeaders } from "./server-headers.mjs";

/** One exit point, so every response (route, static asset, 404) carries the baseline.
 *  Copied first: Response.redirect() and fetch() responses have immutable headers.
 *  @returns {Record<string, string | string[]>} */
export function outgoingHeaders(res) {
  const headers = applyBaselineSecurityHeaders(new Headers(res.headers));
  /** @type {Record<string, string | string[]>} */
  const out = {};
  headers.forEach((value, name) => { if (name.toLowerCase() !== "set-cookie") out[name] = value; });
  const cookies = headers.getSetCookie?.() ?? [];
  if (cookies.length > 0) out["set-cookie"] = cookies;
  return out;
}

export async function writeResponseBody(body, outgoing) {
  const reader = body.getReader();
  let finished = false;
  const cancelReader = () => { void reader.cancel().catch(() => {}); };
  outgoing.once("close", cancelReader);
  outgoing.once("error", cancelReader);
  try {
    while (!outgoing.destroyed && !outgoing.writableEnded) {
      const { done, value } = await reader.read();
      if (done) { finished = true; break; }
      if (outgoing.destroyed || outgoing.writableEnded) break;
      if (!outgoing.write(value)) {
        await new Promise((resolve) => {
          const onReady = () => {
            outgoing.off("drain", onReady);
            outgoing.off("close", onReady);
            outgoing.off("error", onReady);
            resolve();
          };
          outgoing.once("drain", onReady);
          outgoing.once("close", onReady);
          outgoing.once("error", onReady);
        });
      }
    }
    if (!outgoing.destroyed && !outgoing.writableEnded) outgoing.end();
  } finally {
    outgoing.off("close", cancelReader);
    outgoing.off("error", cancelReader);
    if (!finished) cancelReader();
  }
}
