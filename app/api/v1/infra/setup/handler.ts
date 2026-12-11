import { selectionFrom } from "@/lib/infra/connection-dispatch";
import { MSO_ORIGIN } from "@/lib/mcp/ui-config";
import { MsoRequest, MsoResponse } from "@/lib/http/mso-fetch";
import { getSessionContext } from "@/lib/auth/require-session";
import { audit } from "@/lib/host/audit-api";
import { openIntegrationSetup } from "@/lib/infra/setup-capability";
import { readSetupJson } from "@/lib/infra/setup-http";

const headers = { "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer" };

export async function handlePostInfraSetup(req: MsoRequest): Promise<Response> {
  const context = await getSessionContext();
  if (context?.role !== "owner" || !context.session.device_id)
    return MsoResponse.json({ error: "owner_required" }, { status: 403, headers });
  try {
    const body = await readSetupJson(req);
    if (
      Object.keys(body).some((k) => !["provider", "method", "user", "connection"].includes(k)) ||
      typeof body.provider !== "string" ||
      (body.method !== undefined && typeof body.method !== "string")
    )
      throw new Error("invalid");
    const grant = await openIntegrationSetup(body.provider, context.session.device_id, body.method as string | undefined, selectionFrom(body));
    void audit({ action: "infra.write", actor: context.session.device_id, target: body.provider, ok: true, detail: "integration.setup-open" });
    return MsoResponse.json({ ...grant, setupUrl: `${MSO_ORIGIN}/integrations` }, { headers });
  } catch {
    return MsoResponse.json({ error: "setup_unavailable" }, { status: 400, headers });
  }
}
