import { MsoResponse } from "@/lib/http/mso-fetch";
import { verifyAuth } from "@/lib/agent/server";
import { listBackups } from "@/lib/managed-apps/backups";
import { isManagedAppId } from "@/lib/managed-apps/catalog";

export async function handleGetManagedAppBackups(req: Request, id: string): Promise<Response> {
  if (!(await verifyAuth(req))) return MsoResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!isManagedAppId(id)) return MsoResponse.json({ error: "unknown managed application" }, { status: 404 });
  return MsoResponse.json({ backups: await listBackups(id) });
}
