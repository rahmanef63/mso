import { MsoRequest, MsoResponse } from "@/lib/http/mso-fetch";
import { readRequestJson } from "@/lib/security/request-body";
import { AccountProfileError, readAccountProfile, writeAccountProfile } from "@/lib/auth/account-profile";
import { getSessionContext } from "@/lib/auth/require-session";
import { audit } from "@/lib/host/audit-api";
import { IS_DEMO } from "@/lib/demo";

const noStore = { "Cache-Control": "no-store" };

export async function handleGetAccount(): Promise<Response> {
  if (IS_DEMO) return MsoResponse.json({ error: "demo" }, { status: 403, headers: noStore });
  if (!(await getSessionContext())) return MsoResponse.json({ error: "unauthorized" }, { status: 401, headers: noStore });
  try {
    return MsoResponse.json(await readAccountProfile(), { headers: noStore });
  } catch (error) {
    const code = error instanceof AccountProfileError ? error.code : "corrupt";
    return MsoResponse.json({ error: code }, { status: 500, headers: noStore });
  }
}

export async function handlePostAccount(req: MsoRequest): Promise<Response> {
  if (IS_DEMO) return MsoResponse.json({ error: "demo" }, { status: 403, headers: noStore });
  const context = await getSessionContext();
  if (!context || context.role !== "owner") {
    return MsoResponse.json({ error: "owner_required" }, { status: 403, headers: noStore });
  }
  let body: { name?: unknown; icon?: unknown };
  try {
    body = await readRequestJson(req, 128 * 1024);
  } catch {
    return MsoResponse.json({ error: "invalid_body" }, { status: 400, headers: noStore });
  }
  if (body.name === undefined && body.icon === undefined) {
    return MsoResponse.json({ error: "invalid_body" }, { status: 400, headers: noStore });
  }
  try {
    const profile = await writeAccountProfile({ name: body.name, icon: body.icon });
    await audit({
      action: "auth.account",
      actor: context.session.device_id,
      ok: true,
      detail: body.name !== undefined && body.icon !== undefined ? "name,icon" : body.icon !== undefined ? "icon" : "name",
    });
    return MsoResponse.json(profile, { headers: noStore });
  } catch (error) {
    const code = error instanceof AccountProfileError ? error.code : "invalid";
    const status = code === "corrupt" ? 500 : 400;
    return MsoResponse.json({ error: code }, { status, headers: noStore });
  }
}
