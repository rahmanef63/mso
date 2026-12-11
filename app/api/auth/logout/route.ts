import { handlePostLogout } from "./handler";

export async function POST(req: Request) {
  return handlePostLogout(req);
}
