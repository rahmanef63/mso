import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleGetAlfaCockpit } from "./handler";

export async function GET(req: MsoRequest) {
  return handleGetAlfaCockpit(req);
}
