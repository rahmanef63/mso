import { MsoResponse } from "@/lib/http/mso-fetch";
import { verifyAuth } from "@/lib/agent/server";
import { getSessionActor } from "@/lib/auth/require-session";
import { audit } from "@/lib/host/audit-api";
import { installArtCraft } from "@/lib/artcraft/service";

export async function POST(req: Request) {
  if (!(await verifyAuth(req, "owner"))) return MsoResponse.json({ error: "forbidden" }, { status: 403 });
  const actor = (await getSessionActor()) ?? "owner";
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const appId = typeof body.appId === "string" && body.appId.trim() ? body.appId.trim() : undefined;
  const verifyOnly = body.verifyOnly === true;
  const result = await installArtCraft({ appId, all: !appId, verifyOnly });
  await audit({ action: "artcraft.install", actor, target: appId ?? "all", ok: true, detail: verifyOnly ? "verify" : "install" });
  return MsoResponse.json(result);
}
