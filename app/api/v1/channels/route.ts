import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleGetChannels, handlePostChannels } from "./handler";

export async function GET() {
  return handleGetChannels();
}

export async function POST(req: MsoRequest) {
  return handlePostChannels(req);
}
