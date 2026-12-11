import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleGetWorkflow } from "./route-read";
import { handlePostWorkflow } from "./route-mutation";

export async function GET(req: MsoRequest) {
  return handleGetWorkflow(req);
}

export async function POST(req: MsoRequest) {
  return handlePostWorkflow(req);
}
