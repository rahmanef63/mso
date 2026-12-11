import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleGetIntegrations, handlePostIntegrations } from "./handler";

export async function GET(req: MsoRequest) {
  return handleGetIntegrations(req);
}

export async function POST(req: MsoRequest) {
  return handlePostIntegrations(req);
}
