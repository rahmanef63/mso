// Dev only. The child cannot select a route handler, request an audit write,
// supply an error message, or forward credentials.
import { MsoRequest, applyMiddlewareOverrides } from "../../lib/http/mso-fetch.ts";
import { runWithRequestHeaders } from "../../lib/http/request-headers.ts";
import { onRequestError } from "../../lib/http/server-bootstrap.ts";
import { mcpRequestOriginAllowed } from "../../lib/mcp/origin.ts";
import { mcpEnabled } from "../../lib/mcp/scope.ts";
import { proxy } from "../../proxy.ts";
import { requestUrl } from "../server-request.mjs";

// Match the router's catch boundary. Proxy failures occur outside it.
// Never run the policy again if the caller loses the decision.
async function evaluate(req, policy) {
  try {
    return await runWithRequestHeaders(req.headers, () => policy(req));
  } catch (err) {
    await onRequestError(err, { path: req.msoUrl.pathname, method: req.method });
    return { kind: "error" };
  }
}

function originPolicy(req) {
  if (!mcpEnabled()) return { kind: "disabled" };
  if (!mcpRequestOriginAllowed(req)) return { kind: "forbidden" };
  const raw = req.headers.get("origin");
  return { kind: "allowed", origin: raw ? new URL(raw).origin : null };
}

export function preflightAuthority(port) {
  let next = 1;
  return async input => {
    if (!input || Object.keys(input).sort().join() !== "host,id,method,origin,path,proto"
      || !Number.isSafeInteger(input.id) || input.id !== next || input.method !== "OPTIONS"
      || !["/mcp", "/mcp/"].includes(input.path)
      || typeof input.host !== "string" || !input.host || input.host.length > 255
      || typeof input.origin !== "string" || input.origin.length > 8192
      || typeof input.proto !== "string" || input.proto.length > 1024) {
      throw new Error("invalid preflight frame");
    }
    next++;
    const { id, path, method, host, origin, proto } = input;
    const headers = { host, origin, "x-forwarded-proto": proto };
    const url = requestUrl({ url: path, headers }, "localhost", port);
    const raw = new MsoRequest(url, { method, headers });
    const gate = await proxy(raw);
    if (gate.headers.get("x-mso-next") !== "1" || gate.headers.has("x-mso-rewrite")) {
      return { id, kind: "refused" };
    }
    const req = new MsoRequest(url, { method, headers: applyMiddlewareOverrides(raw.headers, gate) });
    const decision = await evaluate(req, originPolicy);
    if (path === "/mcp/" && decision.kind !== "error") {
      // The slash variant receives document policy. The router's catch skips it.
      decision.csp = gate.headers.get("content-security-policy");
      decision.denyFrame = gate.headers.get("x-frame-options") === "DENY";
    }
    return { id, ...decision };
  };
}
