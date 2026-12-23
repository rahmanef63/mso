import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleGetMcpCallback } from "./handler";

export async function GET(req: MsoRequest) {
  return handleGetMcpCallback(req);
}
