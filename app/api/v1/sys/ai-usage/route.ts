import { handleGetSysAiUsage } from "@/lib/host/sys-ai-usage-service";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return handleGetSysAiUsage(req);
}
