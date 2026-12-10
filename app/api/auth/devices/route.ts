import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleGetDevices, handlePostDevices } from "./handler";

export async function GET() {
  return handleGetDevices();
}

export async function POST(req: MsoRequest) {
  return handlePostDevices(req);
}
