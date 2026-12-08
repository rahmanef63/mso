import "server-only";
import { request as httpsRequest } from "node:https";
import { pinnedProviderLookup, type PinnedEndpoint } from "@/lib/host/ssrf";

function toHeaders(raw: NodeJS.Dict<string | string[]>): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(raw)) {
    if (Array.isArray(value)) for (const item of value) headers.append(name, item);
    else if (value !== undefined) headers.set(name, value);
  }
  return headers;
}

export function pinnedHttpsHead(
  endpoint: PinnedEndpoint,
  signal: AbortSignal,
): Promise<{ status: number; headers: Headers }> {
  return new Promise((resolve, reject) => {
    const req = httpsRequest(
      {
        protocol: endpoint.url.protocol,
        hostname: endpoint.url.hostname,
        port: endpoint.url.port || undefined,
        path: `${endpoint.url.pathname}${endpoint.url.search}`,
        method: "HEAD",
        lookup: pinnedProviderLookup(endpoint.address, endpoint.family),
      },
      (res) => {
        res.resume();
        resolve({ status: res.statusCode ?? 502, headers: toHeaders(res.headers) });
      },
    );
    const abort = () => req.destroy(new DOMException("The operation was aborted", "AbortError"));
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    req.once("error", reject);
    req.once("close", () => signal.removeEventListener("abort", abort));
    req.end();
  });
}
