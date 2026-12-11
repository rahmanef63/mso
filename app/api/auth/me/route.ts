import { handleGetMe } from "./handler";

export async function GET() {
  return handleGetMe();
}
