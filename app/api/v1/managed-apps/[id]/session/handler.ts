import { MsoResponse } from "@/lib/http/mso-fetch";
import { getSessionContext } from "@/lib/auth/require-session";
import { roleAtLeast } from "@/lib/auth/roles";
import { isManagedAppId, managedAppMinRole } from "@/lib/managed-apps/catalog";
import { managedAppOrigin } from "@/lib/managed-apps/origin";
import { createManagedAppTicket } from "@/lib/managed-apps/session";
import { getOrcaReadiness } from "@/lib/managed-apps/orca-readiness";
import { createT3PairingClientUrl } from "@/lib/managed-apps/t3-pairing";
import { IS_DEMO } from "@/lib/demo";

const NO_STORE = { "cache-control": "no-store" } as const;

export async function handleGetManagedAppSession(_req: Request, id: string): Promise<Response> {
  const session = await getSessionContext();
  const requiredRole = isManagedAppId(id) ? managedAppMinRole(id) : "owner";
  if (IS_DEMO || !session || !roleAtLeast(session.role, requiredRole))
    return MsoResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  if (!isManagedAppId(id) || !managedAppOrigin(id))
    return MsoResponse.json({ error: "unavailable" }, { status: 404, headers: NO_STORE });
  const origin = managedAppOrigin(id)!;
  const ticket = createManagedAppTicket(id, session.session, process.env.OS_SESSION_SECRET ?? "");

  if (id === "orca") {
    const readiness = await getOrcaReadiness();
    if (!readiness.available) {
      return MsoResponse.json({ error: "unavailable", reason: readiness.reason }, { status: 503, headers: NO_STORE });
    }
    return MsoResponse.json(
      {
        origin,
        ticket,
        pairingUrl: readiness.pairingUrl,
        webClientUrl: readiness.webClientUrl,
        runtimeId: readiness.runtimeId,
      },
      { headers: NO_STORE },
    );
  }

  if (id === "t3") {
    const webClientUrl = await createT3PairingClientUrl(origin);
    return MsoResponse.json(
      webClientUrl ? { origin, ticket, webClientUrl } : { origin, ticket },
      { headers: NO_STORE },
    );
  }

  return MsoResponse.json({ origin, ticket }, { headers: NO_STORE });
}
