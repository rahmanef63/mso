import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleA2AGetRoute } from "./route-get";
import { handleA2APost } from "./route-post";

export async function GET(req: MsoRequest) {
  return handleA2AGetRoute(req);
}

export async function POST(req: MsoRequest) {
  return handleA2APost(req);
}
