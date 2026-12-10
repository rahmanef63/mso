import { MsoResponse } from "@/lib/http/mso-fetch";
import { verifyAuth } from "@/lib/agent/server";
import { getSessionActor } from "@/lib/auth/require-session";
import { apiError, invalidRequest, readJson, requireString } from "@/lib/host/request-api";
import { audit } from "@/lib/host/audit-api";
import { rateLimited } from "@/lib/host/limits-api";
import { writeFile } from "@/lib/host/fs-api";

const FS_WRITE_MAX = 120;
const FS_WRITE_WINDOW_MS = 60_000;

export async function handlePostFsWrite(req: Request): Promise<Response> {
  if (!(await verifyAuth(req)))
    return MsoResponse.json({ error: "unauthorized" }, { status: 401 });

  const actor = await getSessionActor();
  if (rateLimited(`fs.write:${actor ?? "anon"}`, FS_WRITE_MAX, FS_WRITE_WINDOW_MS)) {
    audit({ action: "fs.write", actor, ok: false, detail: "rate-limited" });
    return MsoResponse.json({ error: "Too many write requests, slow down" }, { status: 429 });
  }
  const body = await readJson(req);
  const path = requireString(body, "path");
  if (path === null) return invalidRequest("path");
  const content = requireString(body, "content", { allowEmpty: true });
  if (content === null) return invalidRequest("content");
  try {
    await writeFile(path, content);
    audit({ action: "fs.write", actor, target: path, ok: true });
    return MsoResponse.json({ ok: true });
  } catch (e) {
    audit({ action: "fs.write", actor, target: path, ok: false, detail: String(e) });
    return apiError("fs/write", e);
  }
}
