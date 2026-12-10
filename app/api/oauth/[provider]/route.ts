import { MsoRequest } from "@/lib/http/mso-fetch";
import { handlePostOAuth } from "./handler";

export async function POST(req: MsoRequest, ctx: { params: Promise<{ provider: string }> }) {
  return handlePostOAuth(req, ctx);
}
