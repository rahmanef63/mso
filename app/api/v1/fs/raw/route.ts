import { handleGetFsRaw } from "./handler";

export async function GET(req: Request) {
  return handleGetFsRaw(req);
}
