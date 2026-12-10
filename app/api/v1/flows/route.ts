import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleGetFlows, handlePostFlows } from "./handler";

export async function GET(req: MsoRequest) {
  return handleGetFlows(req);
}

export async function POST(req: MsoRequest) {
  return handlePostFlows(req);
}
