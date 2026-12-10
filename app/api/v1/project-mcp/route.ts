import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleProjectMcp } from "@/lib/mcp/project-mcp-service";

export async function POST(req: MsoRequest) {
  return handleProjectMcp(req);
}
