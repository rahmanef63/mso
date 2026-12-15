import { handleGetMe } from "./handler";

export async function GET(req?: Request) {
  return handleGetMe(req);
}
