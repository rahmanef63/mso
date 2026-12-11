import { MsoRequest } from "@/lib/http/mso-fetch";
import { handlePostDiscover } from "./handler";

export async function POST(req: MsoRequest) {
  return handlePostDiscover(req);
}
