import { handleGetFsList } from "./handler";

export async function GET(req: Request) {
  return handleGetFsList(req);
}
