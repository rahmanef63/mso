import { MsoRequest } from "@/lib/http/mso-fetch";
import { handlePostMcpStart } from "./handler";

export async function POST(req: MsoRequest) {
  return handlePostMcpStart(req);
}
