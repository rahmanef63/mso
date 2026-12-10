import { handlePostFsMkdir } from "./handler";

export async function POST(req: Request) {
  return handlePostFsMkdir(req);
}
