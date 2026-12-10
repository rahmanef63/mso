import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleGetJev, handlePostJev } from "./handler";

export async function GET() {
  return handleGetJev();
}

export async function POST(req: MsoRequest) {
  return handlePostJev(req);
}
