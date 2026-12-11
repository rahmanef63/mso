import { handleGetSysServiceLogs } from "@/lib/host/sys-services-service";

export async function GET(req: Request) {
  return handleGetSysServiceLogs(req);
}
