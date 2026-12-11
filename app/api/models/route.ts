import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleGetModels } from "./handler";

export async function GET(req: MsoRequest) {
  return handleGetModels(req);
}
