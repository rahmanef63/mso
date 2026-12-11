import { handleGetChangelog } from "./handler";

export async function GET() {
  return handleGetChangelog();
}
