import { handleProjectCandidates } from "@/lib/host/project-candidates-service";

export async function GET(req: Request) {
  return handleProjectCandidates(req);
}
