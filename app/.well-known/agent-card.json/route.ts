import { handleGetAgentCard } from "./handler";

export async function GET(req: Request) {
  return handleGetAgentCard(req);
}
