import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleGetShellApps, handlePostShellApps } from "@/lib/surfaces/shell-apps-service";

export async function GET(request: MsoRequest) {
  return handleGetShellApps(request);
}

export async function POST(request: MsoRequest) {
  return handlePostShellApps(request);
}
