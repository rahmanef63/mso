import { handleGetSysAiUsage } from "@/lib/host/sys-ai-usage-service";

export async function GET(req: Request) {
  return handleGetSysAiUsage(req);
}
