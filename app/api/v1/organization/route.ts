import { MsoRequest } from "@/lib/http/mso-fetch";
import { getOrganizationResponse, handleOrganizationAction } from "@/lib/agent/organization-service";

export async function GET(req: MsoRequest) {
  return getOrganizationResponse(req);
}

export async function POST(req: MsoRequest) {
  return handleOrganizationAction(req);
}
