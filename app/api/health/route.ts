import { handleGetHealth } from "./handler";

export async function GET() {
  return handleGetHealth();
}
