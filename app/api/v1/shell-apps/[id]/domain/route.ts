import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleGetShellAppDomain, handlePostShellAppDomain } from "@/lib/surfaces/shell-apps-domain-service";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: MsoRequest, context: Context) {
  return handleGetShellAppDomain(request, context);
}

export async function POST(request: MsoRequest, context: Context) {
  return handlePostShellAppDomain(request, context);
}
