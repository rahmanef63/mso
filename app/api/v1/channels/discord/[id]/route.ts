import { MsoRequest } from "@/lib/http/mso-fetch";
import { handlePostDiscord } from "./handler";

export async function POST(req: MsoRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return handlePostDiscord(req, id);
}
