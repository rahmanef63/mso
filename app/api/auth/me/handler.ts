import { MsoResponse } from "@/lib/http/mso-fetch";
import { getSessionContext } from "@/lib/auth/require-session";
import { requiredRoleForRequest } from "@/lib/agent/server";
import { roleAtLeast } from "@/lib/auth/roles";

export async function handleGetMe(req?: Request): Promise<Response> {
  const context = await getSessionContext();
  const route = req?.headers.get("x-mso-native-route");
  if (route != null) {
    const headers = new Headers({ "Cache-Control": "no-store" });
    if (!context) return new Response(null, { status: 401, headers });
    // The Rust filesystem jail cannot enforce Bun's read roots and per-device limits.
    if (route !== "/api/v1/sys/stats" && route !== "/api/v1/sys/processes") {
      return new Response(null, { status: 403, headers });
    }
    const minimum = requiredRoleForRequest(new Request(new URL(route, "http://localhost")));
    if (!roleAtLeast(context.role, minimum)) return new Response(null, { status: 403, headers });
    headers.set("X-MSO-Native-Authorized", route);
    return new Response(null, { status: 204, headers });
  }
  return MsoResponse.json({
    authenticated: context !== null,
    deviceId: context?.session.device_id ?? null,
    deviceLabel: context?.device.label ?? null,
    role: context?.role ?? null,
  }, { headers: { "Cache-Control": "no-store" } });
}
