import { handlePostFsUpload } from "./handler";

export async function POST(req: Request) {
  return handlePostFsUpload(req);
}
