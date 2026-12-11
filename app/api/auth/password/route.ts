import { MsoRequest } from "@/lib/http/mso-fetch";
import { handlePostPassword } from "./handler";

export async function POST(req: MsoRequest) {
  return handlePostPassword(req);
}
