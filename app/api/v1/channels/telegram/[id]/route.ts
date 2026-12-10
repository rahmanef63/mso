import { MsoRequest } from "@/lib/http/mso-fetch";
import { handlePostTelegram } from "./handler";

export async function POST(req: MsoRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return handlePostTelegram(req, id);
}
