import { handlePostFsCopy } from "./handler";

export async function POST(req: Request) {
  return handlePostFsCopy(req);
}
