import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleGetSkillMarket, handlePostSkillMarket } from "@/lib/skills/skill-market-service";

export async function GET() {
  return handleGetSkillMarket();
}

export async function POST(req: MsoRequest) {
  return handlePostSkillMarket(req);
}
