import { handleGetSysPackages } from "@/lib/host/sys-packages-service";

export async function GET(req: Request) {
  return handleGetSysPackages(req);
}
