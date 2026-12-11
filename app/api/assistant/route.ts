import { handlePostAssistant } from "./handler";

export async function POST(req: Request) {
  return handlePostAssistant(req);
}
