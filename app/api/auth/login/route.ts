import { MsoRequest } from "@/lib/http/mso-fetch";
import { handlePostLogin } from "./handler";
export { clientIp } from "@/lib/host/request-ip";

export async function POST(req: MsoRequest) {
  return handlePostLogin(req);
}
