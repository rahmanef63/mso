import { json, requireOwner } from "@/lib/api/route";
import { loadAppCatalog } from "@/lib/host/app-catalog";

const headers = { "Cache-Control": "no-store, private" };

export async function GET() {
  const auth = await requireOwner({ headers });
  if (auth instanceof Response) return auth;
  return json(await loadAppCatalog(), { headers });
}
