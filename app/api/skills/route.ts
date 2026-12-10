import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleGetSkills } from "./handler";

export async function GET(req: MsoRequest) {
  return handleGetSkills(req);
}
