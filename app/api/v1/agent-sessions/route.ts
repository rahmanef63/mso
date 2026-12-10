import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleGetAgentSessions } from "./handler-get";
import { handlePostAgentSessions } from "./handler-post";

export async function GET(req: MsoRequest) {
  return handleGetAgentSessions(req);
}

export async function POST(req: MsoRequest) {
  return handlePostAgentSessions(req);
}
