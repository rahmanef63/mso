import { handleGetSysStats } from "@/lib/host/sys-system-service";

export async function GET(req: Request) {
  return handleGetSysStats(req);
}
