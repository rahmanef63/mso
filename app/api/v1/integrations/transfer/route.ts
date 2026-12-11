import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleGetIntegrationsTransfer, handlePostIntegrationsTransfer } from "./handler";

export async function GET() {
  return handleGetIntegrationsTransfer();
}

export async function POST(req: MsoRequest) {
  return handlePostIntegrationsTransfer(req);
}
