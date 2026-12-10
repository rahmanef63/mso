import { invalidateDeviceSessions } from "@/lib/auth/device-store";
import { revokeEphemeralViewerSession } from "@/lib/auth/ephemeral-viewer";
import { isEphemeralViewerDeviceId } from "@/lib/auth/session";
import { MsoResponse } from "@/lib/http/mso-fetch";
import { getSessionActor } from "@/lib/auth/require-session";
import { sessionClearHeaders } from "@/lib/auth/session-cookie";
import { audit } from "@/lib/host/audit-api";

export async function handlePostLogout(req: Request): Promise<Response> {
  const actor = await getSessionActor();
  if (actor) {
    if (isEphemeralViewerDeviceId(actor)) revokeEphemeralViewerSession(actor);
    else await invalidateDeviceSessions(actor);
  }
  audit({ action: "auth.logout", actor, ok: true });
  const res = MsoResponse.json({ success: true });
  // Always clear both `__Host-session` and legacy `session` (host-only plus any
  // configured legacy Domain entry). Intentionally preserves the HttpOnly
  // per-device secret cookie so the same enrolled browser can sign back in.
  for (const header of sessionClearHeaders(req)) {
    res.headers.append("set-cookie", header);
  }
  return res;
}
