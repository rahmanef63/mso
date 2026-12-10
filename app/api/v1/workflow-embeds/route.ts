import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleGetWorkflowEmbeds, handlePostWorkflowEmbeds } from "@/lib/host/workflow-embeds-service";

export async function GET(request: MsoRequest) {
  return handleGetWorkflowEmbeds(request);
}

export async function POST(request: MsoRequest) {
  return handlePostWorkflowEmbeds(request);
}
