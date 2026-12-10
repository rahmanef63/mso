import { MsoResponse } from "@/lib/http/mso-fetch";
import { verifyAuth } from "@/lib/agent/server";
import { getSessionActor } from "@/lib/auth/require-session";
import { apiError, invalidRequest, readJson, requireString } from "@/lib/host/request-api";
import { audit } from "@/lib/host/audit-api";
import { move } from "@/lib/host/fs-api";
import { rateLimited } from "@/lib/host/limits-api";

const FS_MOVE_MAX = 120;
const FS_MOVE_WINDOW_MS = 60_000;

export async function handlePostFsMove(req: Request): Promise<Response> {
  if (!(await verifyAuth(req)))
    return MsoResponse.json({ error: "unauthorized" }, { status: 401 });

  const actor = await getSessionActor();
  if (rateLimited(`fs.move:${actor ?? "anon"}`, FS_MOVE_MAX, FS_MOVE_WINDOW_MS)) {
    audit({ action: "fs.move", actor, ok: false, detail: "rate-limited" });
    return MsoResponse.json({ error: "Too many move requests, slow down" }, { status: 429 });
  }
  const body = await readJson(req);
  const from = requireString(body, "from");
  if (from === null) return invalidRequest("from");
  const to = requireString(body, "to");
  if (to === null) return invalidRequest("to");
  try {
    await move(from, to);
    audit({ action: "fs.move", actor, target: `${from} → ${to}`, ok: true });
    return MsoResponse.json({ ok: true });
  } catch (e) {
    audit({ action: "fs.move", actor, target: `${from} → ${to}`, ok: false, detail: String(e) });
    return apiError("fs/move", e);
  }
}
