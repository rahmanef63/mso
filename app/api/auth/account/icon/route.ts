import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleGetAccountIcon, handlePostAccountIcon } from "./handler";

export async function GET(req: MsoRequest) {
  return handleGetAccountIcon(req);
}

export async function POST(req: MsoRequest) {
  return handlePostAccountIcon(req);
}
