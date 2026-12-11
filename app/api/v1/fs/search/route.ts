import { handleGetFsSearch } from "./handler";

export async function GET(req: Request) {
  return handleGetFsSearch(req);
}
