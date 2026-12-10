import { MsoRequest, MsoResponse } from "@/lib/http/mso-fetch";
import { requireSession } from "@/lib/auth/require-session";
import { listProviderSummaries, providerSummariesFromCatalog } from "@/lib/models/discovery.js";

export async function handleGetProviders(req: MsoRequest): Promise<Response> {
  if (!(await requireSession("owner"))) {
    return MsoResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const freeOnly = req.msoUrl.searchParams.get("free") === "1";
  try {
    return MsoResponse.json({ providers: await listProviderSummaries({ freeOnly }) });
  } catch {
    // Keep every endpoint-pinned provider connectable even on a cold offline box,
    // but advertise no free models without catalog pricing evidence.
    return MsoResponse.json({ providers: providerSummariesFromCatalog({}, { freeOnly }) });
  }
}
