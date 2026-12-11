import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleGetGoogleCallback } from "./handler";

export async function GET(req: MsoRequest) {
  return handleGetGoogleCallback(req);
}
