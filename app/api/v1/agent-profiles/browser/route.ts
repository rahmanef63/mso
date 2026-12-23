import { handleGetBrowserAccess, handlePostBrowserAccess } from "./handler";

export async function GET() {
  return handleGetBrowserAccess();
}

export async function POST(req: Request) {
  return handlePostBrowserAccess(req);
}
