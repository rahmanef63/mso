import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleGetComposioSession, handlePostComposioSession } from "./handler";

export async function GET(req: MsoRequest) {
  return handleGetComposioSession(req);
}

export async function POST(req: MsoRequest) {
  return handlePostComposioSession(req);
}
