import { handleGetSysUpdateAutomation, handlePostSysUpdateAutomation } from "@/lib/host/sys-update-automation-service";

export async function GET(req: Request) {
  return handleGetSysUpdateAutomation(req);
}

export async function POST(req: Request) {
  return handlePostSysUpdateAutomation(req);
}
