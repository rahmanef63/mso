import { MsoResponse } from "@/lib/http/mso-fetch";
import { verifyAuth } from "@/lib/agent/server";
import { isManagedAppId } from "@/lib/managed-apps/catalog";
import { listManagedAppJobs } from "@/lib/managed-apps/jobs";

export async function handleGetManagedAppJobs(req: Request, id: string): Promise<Response> {
  if (!(await verifyAuth(req))) return MsoResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!isManagedAppId(id)) return MsoResponse.json({ error: "unknown managed application" }, { status: 404 });
  return MsoResponse.json({ jobs: await listManagedAppJobs(id) });
}
