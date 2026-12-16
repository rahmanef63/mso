import { handleGetCamoufoxSession } from "@/lib/camoufox/http";

// Demo has no host, no display and no session — never hand out a credential there.

export async function GET(req: Request) {
  return handleGetCamoufoxSession(req);
}
