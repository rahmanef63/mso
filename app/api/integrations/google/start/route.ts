import { MsoRequest } from "@/lib/http/mso-fetch";
import { handlePostGoogleStart } from "./handler";

export async function POST(req: MsoRequest) {
  return handlePostGoogleStart(req);
}
