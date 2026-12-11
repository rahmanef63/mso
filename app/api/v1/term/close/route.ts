import { handleTermClose } from "@/lib/host/term-service";

export async function POST(req: Request) {
  return handleTermClose(req);
}
