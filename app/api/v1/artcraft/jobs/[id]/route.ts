import { MsoResponse } from "@/lib/http/mso-fetch";
import { verifyAuth } from "@/lib/agent/server";
import { getSessionActor } from "@/lib/auth/require-session";
import { audit } from "@/lib/host/audit-api";
import { cancelArtCraftJob, getArtCraftJob } from "@/lib/artcraft/service";

export async function GET(req: Request, ctx: { params: Promise<{ id?: string }> }) {
  if (!(await verifyAuth(req))) return MsoResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  if (!id) return MsoResponse.json({ error: "job id required" }, { status: 400 });
  const job = await getArtCraftJob(id);
  if (!job) return MsoResponse.json({ error: "job not found" }, { status: 404 });
  return MsoResponse.json(job);
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id?: string }> }) {
  if (!(await verifyAuth(req))) return MsoResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  if (!id) return MsoResponse.json({ error: "job id required" }, { status: 400 });
  const actor = (await getSessionActor()) ?? "operator";
  const result = await cancelArtCraftJob(id);
  await audit({ action: "artcraft.cancel", actor, target: id, ok: result.cancelled });
  if (!result.job) return MsoResponse.json({ error: "job not found" }, { status: 404 });
  return MsoResponse.json(result);
}
