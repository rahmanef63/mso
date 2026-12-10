import { handlePostAgentProfilesRun } from "./handler";

export async function POST(req: Request) {
  return handlePostAgentProfilesRun(req);
}
