import { statSync } from "node:fs";
import { fileView } from "@/lib/host/native-file-grant";
import { MsoResponse } from "@/lib/http/mso-fetch";
import { getSessionContext } from "@/lib/auth/require-session";
import { requiredRoleForRequest } from "@/lib/agent/server";
import { roleAtLeast } from "@/lib/auth/roles";
import { NATIVE_FILE_ROUTES, nativeFileGrant } from "@/lib/host/fs-api";

export async function handleGetMe(req?: Request): Promise<Response> {
  const context = await getSessionContext();
  const files = req?.headers.get("x-mso-native-files");
  if (files != null) {
    if (!NATIVE_FILE_ROUTES.has(files)) return new Response(null, { status: 403, headers: { "Cache-Control": "no-store" } });
    const minimum = requiredRoleForRequest(new Request(new URL(files, "http://localhost")));
    const reader = context && roleAtLeast(context.role, minimum) ? context.session.device_id : null;
    return nativeFileGrant(files, req?.headers.get("x-mso-native-view") ?? null, reader ?? null);
  }
  const route = req?.headers.get("x-mso-native-route");
  if (route != null) {
    const headers = new Headers({ "Cache-Control": "no-store" });
    if (!context) return new Response(null, { status: 401, headers });
    // Only the same Linux checkout can answer this fixed viewer read.
    if (route === "/api/changelog") {
      const view = fileView();
      const cwd = statSync(".", { bigint: true, throwIfNoEntry: false });
      if (!view || !cwd || !roleAtLeast(context.role, "viewer")
        || req?.headers.get("x-mso-native-view") !== `${view}:${cwd.dev}:${cwd.ino}`) {
        return new Response(null, { status: 403, headers });
      }
      headers.set("X-MSO-Native-Authorized", route);
      return new Response(null, { status: 204, headers });
    }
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
