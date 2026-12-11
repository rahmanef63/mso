import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleGetAgentVault, handlePostAgentVault } from "@/lib/agent-vault/http";

export async function GET(req: MsoRequest) {
  return handleGetAgentVault(req);
}

export async function POST(req: MsoRequest) {
  return handlePostAgentVault(req);
}
