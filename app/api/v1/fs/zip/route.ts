import { handleGetFsZip } from "./handler";

export async function GET(req: Request) {
  return handleGetFsZip(req);
}
