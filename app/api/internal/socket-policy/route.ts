import { handlePostSocketPolicy } from "./handler";

export async function POST(req: Request) {
  return handlePostSocketPolicy(req);
}
