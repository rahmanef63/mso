import { MsoResponse } from "@/lib/http/mso-fetch";
import { verifyAuth } from "@/lib/agent/server";
import { listArtCraftCatalog } from "@/lib/artcraft/service";
import type { ArtCraftPriority } from "@/lib/artcraft/types";

const PRIORITIES = new Set<ArtCraftPriority>(["P0", "P1", "P2", "P3", "P4", "P5"]);

export async function GET(req: Request) {
  if (!(await verifyAuth(req))) return MsoResponse.json({ error: "unauthorized" }, { status: 401 });
  const sp = new URL(req.url).searchParams;
  const rawP = sp.get("priority")?.toUpperCase() ?? "";
  const priority = PRIORITIES.has(rawP as ArtCraftPriority) ? (rawP as ArtCraftPriority) : undefined;
  const catalog = await listArtCraftCatalog({
    query: sp.get("q") ?? sp.get("query") ?? undefined,
    priority,
    format: sp.get("format") ?? undefined,
    category: sp.get("category") ?? undefined,
  });
  return MsoResponse.json(catalog);
}
