import { handleGetFsUsage } from "./handler";

export async function GET(req: Request) {
  return handleGetFsUsage(req);
}
