import { handleGetFsRead } from "./handler";

export async function GET(req: Request) {
  return handleGetFsRead(req);
}
