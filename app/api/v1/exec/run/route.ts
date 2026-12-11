import { handlePostExecRun } from "./handler";

export async function POST(req: Request) {
  return handlePostExecRun(req);
}
