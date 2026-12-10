import { handleTermStream } from "@/lib/host/term-stream-service";

export async function GET(req: Request) {
  return handleTermStream(req);
}
