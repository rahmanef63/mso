import { handleGetMemoryGraph } from "@/lib/memory-graph/service";

export async function GET(req: Request) {
  return handleGetMemoryGraph(req);
}
