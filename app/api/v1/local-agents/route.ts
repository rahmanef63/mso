import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleGetLocalAgents, handlePostLocalAgents } from "./handler";

export async function GET(req: MsoRequest) {
  return handleGetLocalAgents(req);
}

export async function POST(req: MsoRequest) {
  return handlePostLocalAgents(req);
}
