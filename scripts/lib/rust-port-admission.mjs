// Only imported by the development launcher. Use the exact Bun module instance
// behind the direct package handler. No HTTP API accepts an admission decision.
import { requiredRoleForRequest } from "../../lib/agent/server.ts";
import { roleAtLeast } from "../../lib/auth/roles.ts";
import { getSessionContext, readSessionCookiesFromStore, registerSessionCookieReader } from "../../lib/auth/require-session.ts";
import { cookies, runWithRequestHeaders } from "../../lib/http/request-headers.ts";
import { MsoRequest, applyMiddlewareOverrides } from "../../lib/http/mso-fetch.ts";
import { rateLimited } from "../../lib/host/limits-api.ts";
import { proxy } from "../../proxy.ts";

export const packages = "/api/v1/sys/packages";

export function registerReader() {
  registerSessionCookieReader(async () => readSessionCookiesFromStore(await cookies()));
}

async function packagesDecision(req) {
  // Evaluate the role and actor on one live device snapshot. getSessionContext also rejects demo.
  const context = await getSessionContext();
  if (!context?.session.device_id || !roleAtLeast(context.role, requiredRoleForRequest(req))) return 401;
  return rateLimited("sys-package-updates:" + context.session.device_id, 10, 60_000) ? 429 : 200;
}

// The caller supplies no actor, role, key, limit, command or forwarding address.
export function authority() {
  let next = 1;
  return async function decide(input) {
    if (!input || Object.keys(input).sort().join() !== "cookie,host,id,method,path"
      || !Number.isSafeInteger(input.id) || input.id !== next
      || ![packages, packages + "/"].includes(input.path) || !["GET", "HEAD"].includes(input.method)
      || typeof input.cookie !== "string" || input.cookie.length > 16384
      || typeof input.host !== "string" || !input.host || input.host.length > 255) {
      throw new Error("invalid admission frame");
    }
    next++;
    const { id, method, path, host, cookie } = input;
    const req = new MsoRequest("http://localhost" + path, { method, headers: { host, cookie } });
    const gate = await proxy(req);
    if (gate.headers.get("x-mso-next") !== "1" || gate.headers.has("x-mso-rewrite")) {
      return { id, status: 401 };
    }
    const headers = applyMiddlewareOverrides(req.headers, gate);
    const status = await runWithRequestHeaders(headers, () => packagesDecision(req));
    return status === 200 ? { id, status, checkedAt: new Date().toISOString() } : { id, status };
  };
}

// At most one outstanding request. Responses cannot be reused on another
// connection. Bad framing invalidates the channel, including any pending grant.
export async function serveAdmission(reader, writer) {
  const decide = authority();
  let pending = Buffer.alloc(0);
  for await (const chunk of reader) {
    pending = Buffer.concat([pending, chunk]);
    if (pending.length > 40 * 1024) throw new Error("oversized admission frame");
    const end = pending.indexOf(10);
    if (end < 0) continue;
    if (end !== pending.length - 1) throw new Error("unexpected admission frame");
    const decision = await decide(JSON.parse(pending.subarray(0, end).toString()));
    pending = Buffer.alloc(0);
    writer.write(JSON.stringify(decision) + "\n");
  }
}
