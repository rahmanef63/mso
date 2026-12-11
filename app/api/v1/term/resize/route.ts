import { handleTermResize } from "@/lib/host/term-service";

export async function POST(req: Request) {
  return handleTermResize(req);
}
