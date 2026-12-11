import { MsoRequest } from "@/lib/http/mso-fetch";
import { handlePostInfraSetup } from "./handler";

export async function POST(req: MsoRequest) {
  return handlePostInfraSetup(req);
}
