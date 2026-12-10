import { handlePostFsMove } from "./handler";

export async function POST(req: Request) {
  return handlePostFsMove(req);
}
