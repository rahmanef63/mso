import { json } from "@/lib/api/route";
import { verifyAuth } from "@/lib/agent/server";
import { getAiUsageSnapshot } from "@/lib/host/ai-usage-api";
import { apiError } from "@/lib/host/request-api";

export async function handleGetSysAiUsage(req: Request): Promise<Response> {
  if (!(await verifyAuth(req, "owner"))) {
    return json({ error: "unauthorized" }, 401);
  }
  try {
    const url = new URL(req.url);
    const forceRefresh = url.searchParams.get("refresh") === "1";
    const snapshot = await getAiUsageSnapshot({ forceRefresh });
    return json(snapshot, { status: 200, headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    return apiError("sys/ai-usage", error);
  }
}
