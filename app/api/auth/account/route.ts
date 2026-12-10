import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleGetAccount, handlePostAccount } from "./handler";

export async function GET() {
  return handleGetAccount();
}

export async function POST(req: MsoRequest) {
  return handlePostAccount(req);
}
