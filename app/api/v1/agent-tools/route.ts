import { handleGetAgentTools, handlePostAgentTools } from "./handler";

export async function GET() {
  return handleGetAgentTools();
}

export async function POST(req: Request) {
  return handlePostAgentTools(req);
}
