import { MsoResponse } from "@/lib/http/mso-fetch";
import { getSessionActor } from "@/lib/auth/require-session";
import { verifyAuth } from "@/lib/agent/server";
import { apiError } from "@/lib/host/request-api";
import { fileScanLimited, listDir } from "@/lib/host/fs-api";

export async function handleGetFsList(req: Request): Promise<Response> {
  if (!(await verifyAuth(req)))
    return MsoResponse.json({ error: "unauthorized" }, { status: 401 });

  const actor = await getSessionActor();
  if (!actor) return MsoResponse.json({ error: "unauthorized" }, { status: 401 });
  if (fileScanLimited(actor)) return MsoResponse.json({ error: "rate_limited" }, { status: 429 });

  const path = new URL(req.url).searchParams.get("path") ?? "~";
  try {
    return MsoResponse.json(await listDir(path, true, req.signal));
  } catch (e) {
    return apiError("fs/list", e);
  }
}
