import { MsoResponse } from "@/lib/http/mso-fetch";
import { verifyAuth } from "@/lib/agent/server";
import { inspectArtCraftCapabilities } from "@/lib/artcraft/service";

export async function GET(req: Request) {
  if (!(await verifyAuth(req))) return MsoResponse.json({ error: "unauthorized" }, { status: 401 });
  const sp = new URL(req.url).searchParams;
  const action = sp.get("action")?.trim() || "preview";
  const preferRaw = sp.get("preferEngine")?.trim();
  const preferEngine = preferRaw === "pure-code" || preferRaw === "artcraft" ? preferRaw : undefined;
  const fidelityRaw = sp.get("fidelity")?.trim();
  const fidelity = fidelityRaw === "high" ? "high" : "standard";
  const data = await inspectArtCraftCapabilities({
    action,
    inputPath: sp.get("path") ?? undefined,
    format: sp.get("format") ?? undefined,
    outputFormat: sp.get("outputFormat") ?? undefined,
    appId: sp.get("appId") ?? undefined,
    preferEngine,
    fidelity,
  });
  return MsoResponse.json(data);
}
