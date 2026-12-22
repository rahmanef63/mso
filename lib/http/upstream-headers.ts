// Merges response headers from proxy.ts and from upstreams the router fetched itself.

const HOP_BY_HOP = ["connection", "keep-alive", "proxy-authenticate", "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade"];

/** fetch() already decoded the body but still reports the upstream's encoding and
 *  compressed length. Forwarding those makes a browser decode plain bytes and fail. */
export function upstreamResponseHeaders(upstream: Response): Headers {
  const headers = new Headers(upstream.headers);
  for (const name of (headers.get("connection") ?? "").split(",").map((token) => token.trim())) {
    if (/^[A-Za-z0-9-]+$/.test(name)) headers.delete(name);
  }
  for (const name of HOP_BY_HOP) headers.delete(name);
  if (upstream.body && headers.has("content-encoding")) {
    headers.delete("content-encoding");
    headers.delete("content-length");
  }
  return headers;
}

export function copyProxyResponseHeaders(target: Headers, proxyRes: Response): void {
  proxyRes.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (lower.startsWith("x-mso-")) return;
    if (lower === "vary" && target.has("vary")) {
      const existing = (target.get("vary") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
      const seen = new Set(existing.map((s) => s.toLowerCase()));
      for (const token of value.split(",").map((s) => s.trim()).filter(Boolean)) {
        if (!seen.has(token.toLowerCase())) {
          existing.push(token);
          seen.add(token.toLowerCase());
        }
      }
      target.set("vary", existing.join(", "));
      return;
    }
    if (!target.has(key)) target.set(key, value);
  });
}
