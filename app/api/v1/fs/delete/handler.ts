import { MsoResponse } from "@/lib/http/mso-fetch";
import { verifyAuth } from "@/lib/agent/server";
import { getSessionActor } from "@/lib/auth/require-session";
import { apiError, invalidRequest, readJson, requireString } from "@/lib/host/request-api";
import { audit } from "@/lib/host/audit-api";
import { rateLimited } from "@/lib/host/limits-api";
import { remove } from "@/lib/host/fs-api";

const FS_DELETE_MAX = 60;
const FS_DELETE_WINDOW_MS = 60_000;

export async function handleDeleteFs(req: Request): Promise<Response> {
  if (!(await verifyAuth(req)))
    return MsoResponse.json({ error: "unauthorized" }, { status: 401 });

  const actor = await getSessionActor();
  if (rateLimited(`fs.delete:${actor ?? "anon"}`, FS_DELETE_MAX, FS_DELETE_WINDOW_MS)) {
    audit({ action: "fs.delete", actor, ok: false, detail: "rate-limited" });
    return MsoResponse.json({ error: "Too many delete requests, slow down" }, { status: 429 });
  }
  const body = await readJson(req);
  const path = requireString(body, "path");
  if (path === null) return invalidRequest("path");
  try {
    await remove(path);
    audit({ action: "fs.delete", actor, target: path, ok: true });
    return MsoResponse.json({ ok: true });
  } catch (e) {
    audit({ action: "fs.delete", actor, target: path, ok: false, detail: String(e) });
    return apiError("fs/delete", e);
  }
}
