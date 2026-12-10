import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleGetPrefs, handlePostPrefs } from "./handler";

export async function GET() {
  return handleGetPrefs();
}

export async function POST(req: MsoRequest) {
  return handlePostPrefs(req);
}
