import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleGetStatus } from "./handler";

export async function GET(req: MsoRequest) {
  return handleGetStatus(req);
}
