import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleGetProviders } from "./handler";

export async function GET(req: MsoRequest) {
  return handleGetProviders(req);
}
