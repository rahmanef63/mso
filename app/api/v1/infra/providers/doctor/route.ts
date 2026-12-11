import { MsoRequest } from "@/lib/http/mso-fetch";
import { handlePostInfraDoctor } from "./handler";

export async function POST(req: MsoRequest) {
  return handlePostInfraDoctor(req);
}
