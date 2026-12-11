import { handleGetAgentProfiles, handlePostAgentProfiles } from "./handler";

export async function GET() {
  return handleGetAgentProfiles();
}

export async function POST(req: Request) {
  return handlePostAgentProfiles(req);
}
