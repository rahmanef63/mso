import { MsoResponse } from "@/lib/http/mso-fetch";
import { getSessionContext } from "@/lib/auth/require-session";

export async function handleGetMe(): Promise<Response> {
  const context = await getSessionContext();
  return MsoResponse.json({
    authenticated: context !== null,
    deviceId: context?.session.device_id ?? null,
    deviceLabel: context?.device.label ?? null,
    role: context?.role ?? null,
  }, { headers: { "Cache-Control": "no-store" } });
}
